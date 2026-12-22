// Local proxy for the Namecheap API. Serves the page in ../ui and forwards a short
// allow-list of DNS commands, adding the credentials on the way out.

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import http from 'node:http';
import { networkInterfaces } from 'node:os';
import { uiBundle } from './bundle.mjs';
import { forgetKeys, loadConfig } from './config.mjs';
import { logCall, outcome } from './log.mjs';
import { callNamecheap, publicIp } from './namecheap.mjs';

const MAX_BODY = 1024 * 1024;

const uiFile = (name) => readFile(new URL(`../ui/${name}`, import.meta.url), 'utf8');
const PAGE = {
	'/': ['text/html; charset=utf-8', async (nonce) => (await uiFile('index.html')).replace('{{nonce}}', nonce)],
	'/theme.js': ['text/javascript; charset=utf-8', () => uiFile('theme.js')],
	'/main.js': ['text/javascript; charset=utf-8', async () => (await uiBundle()).js],
	'/main.css': ['text/css; charset=utf-8', async () => (await uiBundle()).css],
	'/icon.svg': ['image/svg+xml', () => uiFile('icon.svg')],
};

// The API key can also buy, transfer and delete things. Nothing outside this
// list, and no parameter outside these patterns, ever reaches Namecheap.
const COMMANDS = {
	'namecheap.domains.getList': /^(Page|PageSize|SortBy)$/,
	'namecheap.domains.dns.getHosts': /^(SLD|TLD)$/,
	'namecheap.domains.dns.setHosts': /^(SLD|TLD|EmailType|(HostName|RecordType|Address|MXPref|TTL)\d{1,4})$/,
	'namecheap.domains.dns.getsrvrecords': /^(SLD|TLD)$/, // undocumented, read-only here
};

// The nonce is for the few <style> tags Radix adds (see ui/lib/nonce.ts).
function send(res, status, type, body, nonce) {
	res.writeHead(status, {
		'Content-Type': type,
		'Cache-Control': 'no-store',
		'X-Content-Type-Options': 'nosniff',
		'Referrer-Policy': 'no-referrer',
		'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src 'self'${nonce ? ` 'nonce-${nonce}'` : ''}; connect-src 'self'; img-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'`,
	});
	res.end(body);
}
const json = (res, status, value) => send(res, status, 'application/json; charset=utf-8', JSON.stringify(value));

async function readBody(req) {
	const chunks = [];
	let size = 0;
	for await (const chunk of req) {
		size += chunk.length;
		if (size > MAX_BODY) throw new Error('request too large');
		chunks.push(chunk);
	}
	return Buffer.concat(chunks).toString('utf8');
}

async function handleConfig(res, mock) {
	if (mock) return json(res, 200, { ready: true, demo: true, sandbox: false, account: 'demo', ip: '203.0.113.7' });
	forgetKeys(); // the page asks for this when connecting, maybe just after a new login
	const config = await loadConfig();
	const ip = await publicIp(config).catch(() => '');
	// The key itself never goes to the browser.
	json(res, 200, {
		ready: Boolean(config.apiUser && config.apiKey),
		demo: false,
		sandbox: config.sandbox,
		account: config.apiUser,
		ip,
	});
}

async function handleApi(req, res, mock) {
	let command, params;
	try {
		({ command, params = {} } = JSON.parse(await readBody(req)));
	} catch {
		return json(res, 400, { error: 'Bad request body.' });
	}
	const allowed = Object.hasOwn(COMMANDS, command) ? COMMANDS[command] : null;
	if (!allowed) return json(res, 403, { error: 'That command is not allowed by this proxy.' });
	const bad = Object.entries(params).find(([k, v]) => !allowed.test(k) || typeof v !== 'string');
	if (bad) return json(res, 400, { error: `Parameter ${bad[0]} is not allowed for ${command}.` });

	const started = Date.now();
	let upstream;
	try {
		if (mock) {
			upstream = await mock.handle({ ...params, Command: command });
		} else {
			const config = await loadConfig();
			if (!config.apiUser || !config.apiKey) return json(res, 409, { error: 'Run namedrop login to add your username and key.' });
			upstream = await callNamecheap(config, command, params);
		}
	} catch (err) {
		logCall(command, started, [`failed: ${err.message}`, 'bad']);
		return json(res, 502, { error: `Couldn’t reach Namecheap: ${err.message}.` });
	}
	logCall(command, started, outcome(upstream));
	// 405 is how Namecheap says "rate limited".
	if (upstream.status === 405)
		return json(res, 429, { error: 'Namecheap’s limit of 20 requests a minute was reached. Wait a minute, then try again.' });
	if (upstream.status !== 200) return json(res, 502, { error: `Namecheap answered with HTTP ${upstream.status}.` });
	send(res, 200, 'text/xml; charset=utf-8', upstream.body);
}

/** This machine's IPv4 addresses on the network, private (LAN) ranges first. */
export function lanAddresses(interfaces = networkInterfaces()) {
	const all = Object.values(interfaces)
		.flat()
		.filter((a) => a.family === 'IPv4' && !a.internal)
		.map((a) => a.address);
	const isPrivate = (a) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a);
	return [...new Set([...all.filter(isPrivate), ...all.filter((a) => !isPrivate(a))])];
}

function hasToken(req, token) {
	const sent = Buffer.from(req.headers.authorization ?? '');
	const want = Buffer.from(`Bearer ${token}`);
	return sent.length === want.length && timingSafeEqual(sent, want);
}

/** Resolves to { url, lan, stop }: the link to open here, and the ones for other devices (empty without `lan`). */
export async function startServer({ port, demo = false, lan = false, token = randomBytes(16).toString('hex') }) {
	const mock = demo ? await import('./mock.mjs') : null;
	const local = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);

	const server = http.createServer(async (req, res) => {
		try {
			// Refuse other hostnames (DNS rebinding). On a network the name varies, and the token is the guard.
			if (!lan && !local.has(req.headers.host)) return json(res, 403, { error: 'Unexpected Host header.' });
			const { pathname } = new URL(req.url, 'http://localhost');
			if (pathname === '/api' || pathname === '/config') {
				if (!hasToken(req, token)) return json(res, 401, { error: 'token' });
			}
			if (req.method === 'POST' && pathname === '/api') {
				// and other sites' pages (CSRF)
				if (req.headers.origin !== `http://${req.headers.host}`) return json(res, 403, { error: 'Unexpected Origin header.' });
				if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) return json(res, 415, { error: 'Send JSON.' });
				return await handleApi(req, res, mock);
			}
			if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed.' });
			if (pathname === '/config') return await handleConfig(res, mock);
			if (Object.hasOwn(PAGE, pathname)) {
				const [type, body] = PAGE[pathname];
				const nonce = randomBytes(16).toString('base64');
				return send(res, 200, type, await body(nonce), nonce);
			}
			json(res, 404, { error: 'Not found.' });
		} catch (err) {
			console.error(err);
			if (!res.headersSent) json(res, 500, { error: 'The local server hit an error. See its terminal output.' });
		}
	});
	await new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', resolve);
	});
	uiBundle().catch(() => {}); // a head start; a request for the page reports any error
	const link = (host) => `http://${host}:${port}/#t=${token}`;
	return { url: link('localhost'), lan: lan ? lanAddresses().map(link) : [], stop: () => server.close() };
}
