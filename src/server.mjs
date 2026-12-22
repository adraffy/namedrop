// Local proxy for the Namecheap API. Serves ./public and forwards a short
// allow-list of DNS commands, adding the credentials on the way out.

import { readFile } from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import { envFile, loadConfig, tilde } from './config.mjs';

const MAX_BODY = 1024 * 1024;

const STATIC = {
	'/': ['index.html', 'text/html; charset=utf-8'],
	'/app.js': ['app.js', 'text/javascript; charset=utf-8'],
	'/dns.js': ['dns.js', 'text/javascript; charset=utf-8'],
	'/style.css': ['style.css', 'text/css; charset=utf-8'],
};

// The API key can also buy, transfer and delete things. Nothing outside this
// list, and no parameter outside these patterns, ever reaches Namecheap.
const COMMANDS = {
	'namecheap.domains.getList': /^(Page|PageSize|SortBy)$/,
	'namecheap.domains.dns.getHosts': /^(SLD|TLD)$/,
	'namecheap.domains.dns.setHosts': /^(SLD|TLD|EmailType|(HostName|RecordType|Address|MXPref|TTL)\d{1,4})$/,
	'namecheap.domains.dns.getsrvrecords': /^(SLD|TLD)$/, // undocumented, read-only here
};

const apiHost = (config) => (config.sandbox ? 'api.sandbox.namecheap.com' : 'api.namecheap.com');

// Namecheap only whitelists IPv4 addresses, so never leave over IPv6.
function request(host, path, { method = 'GET', body } = {}) {
	return new Promise((resolve, reject) => {
		const headers = { 'User-Agent': 'namecheap-dns-ui/1.0' };
		if (body !== undefined) {
			headers['Content-Type'] = 'application/x-www-form-urlencoded';
			headers['Content-Length'] = Buffer.byteLength(body);
		}
		const req = https.request({ host, path, method, headers, family: 4, timeout: 45_000 }, (res) => {
			const chunks = [];
			res.on('data', (c) => chunks.push(c));
			res.on('error', reject);
			res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
		});
		req.on('timeout', () => req.destroy(new Error('timed out')));
		req.on('error', reject);
		req.end(body);
	});
}

// Namecheap sits behind Cloudflare, whose trace page reports the address our
// requests arrive from: the one that has to be whitelisted.
let detected = { ip: '', at: 0 };
async function publicIp(config) {
	if (config.clientIp) return config.clientIp;
	if (detected.ip && Date.now() - detected.at < 5 * 60_000) return detected.ip;
	const res = await request(apiHost(config), '/cdn-cgi/trace');
	const ip = /^ip=(\d{1,3}(?:\.\d{1,3}){3})$/m.exec(res.body)?.[1];
	if (!ip) throw new Error(`could not detect this machine’s public IPv4 address; set NAMECHEAP_CLIENT_IP in ${tilde(envFile())}`);
	detected = { ip, at: Date.now() };
	return ip;
}

function send(res, status, type, body) {
	res.writeHead(status, {
		'Content-Type': type,
		'Cache-Control': 'no-store',
		'X-Content-Type-Options': 'nosniff',
		'Referrer-Policy': 'no-referrer',
		'Content-Security-Policy':
			"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'",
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
	const config = await loadConfig();
	const missing = [];
	if (!config.apiUser) missing.push('NAMECHEAP_API_USER');
	if (!config.apiKey) missing.push('NAMECHEAP_API_KEY');
	const ip = await publicIp(config).catch(() => '');
	// The key itself never goes to the browser.
	json(res, 200, {
		ready: missing.length === 0,
		missing,
		demo: false,
		sandbox: config.sandbox,
		account: config.apiUser,
		ip,
		envFile: tilde(envFile()),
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
			if (!config.apiUser || !config.apiKey)
				return json(res, 401, { error: `Add your Namecheap API user and key to ${tilde(envFile())}.` });
			const form = new URLSearchParams({
				...params,
				Command: command,
				ApiUser: config.apiUser,
				ApiKey: config.apiKey,
				UserName: config.userName,
				ClientIp: await publicIp(config),
			});
			upstream = await request(apiHost(config), '/xml.response', { method: 'POST', body: form.toString() });
			if (/Number="1011150"/.test(upstream.body)) detected = { ip: '', at: 0 }; // IP changed or isn't whitelisted
		}
	} catch (err) {
		console.log(`${command}  failed: ${err.message}`);
		return json(res, 502, { error: `Couldn’t reach Namecheap: ${err.message}.` });
	}
	console.log(`${command}  ${upstream.status}  ${Date.now() - started}ms`);
	// 405 is how Namecheap says "rate limited".
	if (upstream.status === 405)
		return json(res, 429, { error: 'Namecheap’s limit of 20 requests a minute was reached. Wait a minute, then try again.' });
	if (upstream.status !== 200) return json(res, 502, { error: `Namecheap answered with HTTP ${upstream.status}.` });
	send(res, 200, 'text/xml; charset=utf-8', upstream.body);
}

/** Listen on this machine only. Resolves to the URL to open. */
export async function startServer({ port, demo = false }) {
	const mock = demo ? await import('./mock.mjs') : null;
	const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`]);
	const origins = new Set([...hosts].map((h) => `http://${h}`));

	const server = http.createServer(async (req, res) => {
		try {
			// Refuse other hostnames (DNS rebinding) and other sites' pages (CSRF).
			if (!hosts.has(req.headers.host)) return json(res, 403, { error: 'Unexpected Host header.' });
			const { pathname } = new URL(req.url, 'http://localhost');
			if (req.method === 'POST' && pathname === '/api') {
				if (!origins.has(req.headers.origin)) return json(res, 403, { error: 'Unexpected Origin header.' });
				if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) return json(res, 415, { error: 'Send JSON.' });
				return await handleApi(req, res, mock);
			}
			if (req.method !== 'GET') return json(res, 405, { error: 'Method not allowed.' });
			if (pathname === '/config') return await handleConfig(res, mock);
			if (Object.hasOwn(STATIC, pathname)) {
				const [name, type] = STATIC[pathname];
				return send(res, 200, type, await readFile(new URL(`public/${name}`, import.meta.url)));
			}
			json(res, 404, { error: 'Not found.' });
		} catch (err) {
			console.error(err);
			if (!res.headersSent) json(res, 500, { error: 'The local server hit an error. See its terminal output.' });
		}
	});
	await new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(port, '127.0.0.1', resolve);
	});
	return `http://localhost:${port}`;
}
