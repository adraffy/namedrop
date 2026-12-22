import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import test, { after, before } from 'node:test';
import * as dns from '../src/public/dns.js';

const rec = (type, host, value, extra = {}) => ({ type, host, value, ttl: 1799, pref: 0, ...extra });
const added = (r) => ({ rec: r, orig: null, deleted: false });

test('splits multi-part TLDs', () => {
	assert.deepEqual(dns.splitDomain('example.co.uk'), { SLD: 'example', TLD: 'co.uk' });
});

test('strips the domain from pasted hosts', () => {
	assert.equal(dns.cleanHost('_acme.WWW.example.com.', 'example.com'), '_acme.www');
	assert.equal(dns.cleanHost('example.com', 'example.com'), '@');
	assert.equal(dns.cleanHost('', 'example.com'), '@');
	assert.equal(dns.cleanHost('notexample.com', 'example.com'), 'notexample.com');
});

test('validates values by type', () => {
	const error = (r) => dns.checkRow(added(r), [], 'MX').error;
	for (const good of [
		rec('A', '@', '192.0.2.1'),
		rec('AAAA', '*', '2001:db8::1'),
		rec('CNAME', 'www', 'x.example.net.'),
		rec('CNAME', 's1._domainkey', 's1._domainkey.example.net'),
		rec('TXT', '_dmarc', 'v=DMARC1; p=none'),
		rec('CAA', '@', '0 issue "letsencrypt.org"'),
		rec('URL301', 'go', 'https://example.net/a?b=c'),
		rec('MX', '@', 'mx.example.net', { pref: 0 }),
	])
		assert.equal(error(good), undefined, JSON.stringify(good));
	for (const bad of [
		rec('A', '@', '192.0.2.256'),
		rec('A', '@', 'example.net'),
		rec('AAAA', '@', '192.0.2.1'),
		rec('CNAME', 'www', 'https://example.net'),
		rec('CNAME', 'www', '192.0.2.1'),
		rec('CAA', '@', 'letsencrypt.org'),
		rec('URL', '@', 'example.net'),
		rec('TXT', '@', ''),
		rec('TXT', 'a b', 'x'),
		rec('MX', '@', 'mx.example.net', { pref: NaN }),
	])
		assert.ok(error(bad), JSON.stringify(bad));
});

test('blocks MX under the wrong mail mode, even on untouched rows', () => {
	const rows = dns.rowsFrom([rec('MX', '@', 'mx.example.net', { pref: 10 })]);
	assert.equal(dns.checkRow(rows[0], rows, 'GMAIL').needsMode, 'MX');
	assert.equal(dns.checkRow(rows[0], rows, 'MX').error, undefined);
});

test('ignores trailing dots and TTL 0, notices real edits', () => {
	assert.ok(dns.sameRecord(rec('CNAME', 'a', 'x.example.net.'), rec('CNAME', 'A', 'x.example.net', { ttl: 0 })));
	assert.ok(!dns.sameRecord(rec('TXT', 'a', 'Abc'), rec('TXT', 'a', 'abc')));
	assert.ok(!dns.sameRecord(rec('MX', '@', 'm.example.net', { pref: 10 }), rec('MX', '@', 'm.example.net', { pref: 20 })));
});

test('sends every record, and EmailType only when it matters', () => {
	const plain = dns.setHostsParams('example.com', [rec('A', '@', '192.0.2.1'), rec('TXT', 'b', 'x')], 'GMAIL', 'GMAIL');
	assert.deepEqual(plain, {
		SLD: 'example',
		TLD: 'com',
		HostName1: '@',
		RecordType1: 'A',
		Address1: '192.0.2.1',
		TTL1: '1799',
		HostName2: 'b',
		RecordType2: 'TXT',
		Address2: 'x',
		TTL2: '1799',
	});
	const mx = dns.setHostsParams('example.com', [rec('MX', '@', 'm.example.net', { pref: 5 })], 'MX', 'MX');
	assert.equal(mx.EmailType, 'MX');
	assert.equal(mx.MXPref1, '5');
});

test('rebases edits onto a changed zone without losing or reviving anything', () => {
	const a = rec('A', '@', '192.0.2.1'),
		b = rec('TXT', 'b', 'x'),
		c = rec('TXT', 'c', 'y');
	const rows = dns.rowsFrom([a, b]);
	rows.find((r) => r.orig === a).rec.value = '192.0.2.2';
	rows.find((r) => r.orig === b).deleted = true;
	rows.unshift(added(rec('TXT', 'new', 'z')));
	const next = dns.rebase(rows, [a, c]); // b already gone, c appeared
	assert.deepEqual(
		dns
			.finalRecords(next)
			.map((r) => `${r.host} ${r.value}`)
			.sort(),
		['@ 192.0.2.2', 'c y', 'new z'],
	);
});

test('loads a snapshot as edits', () => {
	const now = [rec('A', '@', '192.0.2.2'), rec('TXT', 'extra', 'x')];
	const then = [rec('A', '@', '192.0.2.1'), rec('TXT', 'gone', 'y')];
	const rows = dns.rowsToward(now, then);
	assert.ok(dns.sameZone({ mode: '', records: dns.finalRecords(rows) }, { mode: '', records: then }));
	assert.deepEqual(
		dns
			.changes(rows, 'MX', 'MX')
			.map((c) => c.kind)
			.sort(),
		['add', 'edit', 'remove'],
	);
});

// ------------------------------------------------------------- the proxy

const PORT = 5391;
let child;
before(async () => {
	child = spawn(process.execPath, ['src/cli.mjs', '--demo', '--no-open', '--port', String(PORT)], {
		cwd: new URL('..', import.meta.url).pathname,
	});
	await new Promise((resolve, reject) => {
		child.stdout.once('data', resolve);
		child.once('exit', () => reject(new Error('server exited')));
	});
});
after(() => child.kill());

const post = (body, headers = {}) =>
	new Promise((resolve, reject) => {
		const req = http.request(
			{
				port: PORT,
				host: '127.0.0.1',
				path: '/api',
				method: 'POST',
				headers: { Host: `localhost:${PORT}`, Origin: `http://localhost:${PORT}`, 'Content-Type': 'application/json', ...headers },
			},
			(res) => {
				let text = '';
				res
					.on('data', (d) => {
						text += d;
					})
					.on('end', () => resolve({ status: res.statusCode, text }));
			},
		);
		req.on('error', reject);
		req.end(JSON.stringify(body));
	});
const zone = { SLD: 'example', TLD: 'com' };

test('proxy refuses other sites, other hosts and other commands', async () => {
	const get = { command: 'namecheap.domains.dns.getHosts', params: zone };
	assert.equal((await post(get)).status, 200);
	assert.equal((await post(get, { Origin: 'https://evil.example' })).status, 403);
	assert.equal((await post(get, { Host: `evil.example:${PORT}` })).status, 403);
	assert.equal((await post(get, { 'Content-Type': 'text/plain' })).status, 415);
	assert.equal((await post({ command: 'namecheap.domains.create', params: {} })).status, 403);
	assert.equal((await post({ command: 'constructor', params: {} })).status, 403);
	assert.equal((await post({ command: get.command, params: { ...zone, ApiKey: 'x' } })).status, 400);
	assert.equal((await post({ command: get.command, params: { ...zone, Command: 'namecheap.domains.create' } })).status, 400);
});

test('mock zone round-trips through setHosts, and drops MX in the wrong mode', async () => {
	const records = [rec('A', '@', '192.0.2.1'), rec('CAA', '@', '0 issue "a&b<c>"'), rec('MX', '@', 'm.example.net', { pref: 5 })];
	await post({ command: 'namecheap.domains.dns.setHosts', params: dns.setHostsParams('example.com', records, 'MX', 'MX') });
	const kept = (await post({ command: 'namecheap.domains.dns.getHosts', params: zone })).text;
	assert.equal(kept.match(/<host /g).length, 3);
	assert.match(kept, /MXPref="5"/);
	await post({ command: 'namecheap.domains.dns.setHosts', params: dns.setHostsParams('example.com', records, 'NONE', 'MX') });
	assert.equal((await post({ command: 'namecheap.domains.dns.getHosts', params: zone })).text.match(/<host /g).length, 2);
});
