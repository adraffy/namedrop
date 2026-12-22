import assert from 'node:assert/strict';
import test from 'node:test';
import * as dns from '../ui/lib/dns.ts';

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

test('rebasing edits that are already in the zone does not add them twice', () => {
	const rows = dns.rowsFrom([rec('A', '@', '192.0.2.1')]);
	rows[0].rec.value = '192.0.2.2';
	rows.unshift(added(rec('TXT', 'new', 'z')));
	const next = dns.rebase(rows, dns.finalRecords(rows));
	assert.equal(next.length, 2);
	assert.deepEqual(dns.changes(next, 'MX', 'MX'), []);
});

test('turns earlier records into edits', () => {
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

test('finds the setting names in TXT and CAA values', () => {
	const names = (type, value) => {
		const parts = dns.valueParts(rec(type, '@', value));
		assert.equal(parts.map(([text]) => text).join(''), value);
		return parts.filter(([, isName]) => isName).map(([text]) => text);
	};
	assert.deepEqual(names('TXT', 'v=spf1 a mx ip4:192.0.2.0/24 include:_spf.example.net redirect=x.net ~all'), [
		'v',
		'a',
		'mx',
		'ip4',
		'include',
		'redirect',
		'~all',
	]);
	assert.deepEqual(names('TXT', 'v=DMARC1; p=quarantine;rua=mailto:a@example.com'), ['v', 'p', 'rua']);
	assert.deepEqual(names('TXT', '"k=rsa; p=MIGfMA0GCSq=="'), ['k', 'p']);
	assert.deepEqual(names('TXT', 'google-site-verification=abc_123='), ['google-site-verification']);
	assert.deepEqual(names('CAA', '0 issuewild "letsencrypt.org"'), ['issuewild']);
	for (const plain of ['', 'just some words; and more', 'c29tZSB0ZXh0==', 'a mx all']) assert.deepEqual(names('TXT', plain), []);
	assert.deepEqual(names('CNAME', 'v=spf1 all'), []);
});

test('sorts rows by their saved values, with new rows on top', () => {
	const rows = dns.rowsFrom([
		rec('A', 'b', '10.0.0.10', { ttl: 300 }),
		rec('TXT', '@', 'hello'),
		rec('A', 'a', '10.0.0.2', { ttl: 60 }),
		rec('URL301', '*', 'https://example.net/'),
	]);
	const order = (by, desc = false, from = rows) => dns.sortRows(from, { by, desc }).map((r) => r.rec.host);
	assert.deepEqual(order('host'), ['@', '*', 'a', 'b']);
	assert.deepEqual(order('host', true), ['b', 'a', '*', '@']);
	assert.deepEqual(order('type'), ['a', 'b', '*', '@']);
	assert.deepEqual(order('type', true), ['@', '*', 'a', 'b']); // ties keep the usual order
	assert.deepEqual(order('value'), ['a', 'b', '@', '*']);
	assert.deepEqual(order('ttl'), ['@', '*', 'a', 'b']);

	const edited = rows.map((r) => (r.rec.host === 'a' ? { ...r, rec: { ...r.rec, value: '99.0.0.1' } } : r));
	const fresh = dns.makeRow(rec('A', 'new', '50.0.0.1'));
	assert.deepEqual(order('value', false, [...edited, fresh]), ['new', 'a', 'b', '@', '*']);
});
