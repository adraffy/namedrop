import assert from 'node:assert/strict';
import http from 'node:http';
import test, { after, before } from 'node:test';
import { lanAddresses, startServer } from '../src/server.mjs';
import * as dns from '../ui/lib/dns.ts';

const PORT = 5391;
const LAN_PORT = 5393;
const token = 'test-token';
const servers = [];
before(async () => {
	servers.push(await startServer({ port: PORT, demo: true, token }), await startServer({ port: LAN_PORT, demo: true, lan: true, token }));
});
after(() => servers.forEach((s) => void s.stop()));

function send(path, { port = PORT, method = 'POST', body, headers = {} } = {}) {
	const host = `localhost:${port}`;
	const defaults = { Host: host, Origin: `http://${host}`, 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
	return new Promise((resolve, reject) => {
		const req = http.request({ port, host: '127.0.0.1', path, method, headers: { ...defaults, ...headers } }, (res) => {
			let text = '';
			res.on('data', (d) => {
				text += d;
			});
			res.on('end', () => resolve({ status: res.statusCode, text }));
		});
		req.on('error', reject);
		req.end(body && JSON.stringify(body));
	});
}
const zone = { SLD: 'example', TLD: 'com' };
const getHosts = { command: 'namecheap.domains.dns.getHosts', params: zone };
const status = async (body, headers, port) => (await send('/api', { body, headers, port })).status;

test('refuses other sites, other hosts and requests without the token', async () => {
	assert.equal(await status(getHosts), 200);
	assert.equal(await status(getHosts, { Origin: 'https://evil.example' }), 403);
	assert.equal(await status(getHosts, { Host: `evil.example:${PORT}`, Origin: `http://evil.example:${PORT}` }), 403);
	assert.equal(await status(getHosts, { 'Content-Type': 'text/plain' }), 415);
	assert.equal(await status(getHosts, { Authorization: '' }), 401);
	assert.equal(await status(getHosts, { Authorization: 'Bearer test-tokem' }), 401);
	assert.equal((await send('/config', { method: 'GET', headers: { Authorization: '' } })).status, 401);
	assert.equal((await send('/', { method: 'GET', headers: { Authorization: '' } })).status, 200);
});

test('refuses other commands and parameters', async () => {
	assert.equal(await status({ command: 'namecheap.domains.create', params: {} }), 403);
	assert.equal(await status({ command: 'constructor', params: {} }), 403);
	assert.equal(await status({ ...getHosts, params: { ...zone, ApiKey: 'x' } }), 400);
	assert.equal(await status({ ...getHosts, params: { ...zone, Command: 'namecheap.domains.create' } }), 400);
});

test('on a network, any hostname works but the token and origin still have to match', async () => {
	const name = `my-mac.local:${LAN_PORT}`;
	const via = { Host: name, Origin: `http://${name}` };
	assert.equal(await status(getHosts, via, LAN_PORT), 200);
	assert.equal(await status(getHosts, { ...via, Authorization: '' }, LAN_PORT), 401);
	assert.equal(await status(getHosts, { ...via, Origin: 'https://evil.example' }, LAN_PORT), 403);
	assert.deepEqual(servers[0].lan, []);
	assert.match(servers[0].url, /^http:\/\/localhost:5391\/#t=test-token$/);
});

test('lists private addresses first', () => {
	const v4 = (address, internal = false) => ({ family: 'IPv4', address, internal });
	const found = lanAddresses({
		lo: [v4('127.0.0.1', true)],
		vpn: [v4('100.64.0.2')],
		en0: [{ family: 'IPv6', address: 'fe80::1' }, v4('192.168.1.20')],
	});
	assert.deepEqual(found, ['192.168.1.20', '100.64.0.2']);
});

test('mock zone round-trips through setHosts, and drops MX in the wrong mode', async () => {
	const rec = (type, host, value, pref = 0) => ({ type, host, value, ttl: 1799, pref });
	const records = [rec('A', '@', '192.0.2.1'), rec('CAA', '@', '0 issue "a&b<c>"'), rec('MX', '@', 'm.example.net', 5)];
	const save = (mode) =>
		send('/api', { body: { command: 'namecheap.domains.dns.setHosts', params: dns.setHostsParams('example.com', records, mode, 'MX') } });
	const count = async () => (await send('/api', { body: getHosts })).text.match(/<host /g).length;
	await save('MX');
	assert.equal(await count(), 3);
	await save('NONE');
	assert.equal(await count(), 2);
});

test('serves a built page whose policy covers what it needs', async () => {
	const get = (path) => fetch(`http://localhost:${PORT}${path}`);
	const page = await get('/');
	const policy = page.headers.get('content-security-policy');
	const [, nonce] = /nonce="([^"]+)"/.exec(await page.text());
	assert.ok(policy.includes(`'nonce-${nonce}'`));
	assert.ok(!policy.includes('unsafe'));
	assert.ok(!(await (await get('/')).text()).includes(nonce)); // new each time

	assert.match(await (await get('/main.js')).text(), /Review changes/);
	const css = await (await get('/main.css')).text();
	assert.match(css, /\.flex\{/); // utility classes were found
	assert.match(css, /940px/);
	assert.equal((await get('/icon.svg')).status, 200);
	assert.equal((await get('/theme.js')).status, 200);
	assert.equal((await get('/main.tsx')).status, 404);
});
