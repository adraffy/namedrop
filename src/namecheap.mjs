// The connection to Namecheap.

import https from 'node:https';
import { envFile, tilde } from './config.mjs';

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
export async function publicIp(config) {
	if (config.clientIp) return config.clientIp;
	if (detected.ip && Date.now() - detected.at < 5 * 60_000) return detected.ip;
	const res = await request(apiHost(config), '/cdn-cgi/trace');
	const ip = /^ip=(\d{1,3}(?:\.\d{1,3}){3})$/m.exec(res.body)?.[1];
	if (!ip) throw new Error(`could not detect this machine’s public IPv4 address; set NAMECHEAP_CLIENT_IP in ${tilde(envFile())}`);
	detected = { ip, at: Date.now() };
	return ip;
}

/** Run one API command. Resolves to the raw { status, body }. */
export async function callNamecheap(config, command, params) {
	const form = new URLSearchParams({
		...params,
		Command: command,
		ApiUser: config.apiUser,
		ApiKey: config.apiKey,
		UserName: config.userName,
		ClientIp: await publicIp(config),
	});
	const res = await request(apiHost(config), '/xml.response', { method: 'POST', body: form.toString() });
	if (/Number="1011150"/.test(res.body)) detected = { ip: '', at: 0 }; // the IP changed or isn't whitelisted
	return res;
}
