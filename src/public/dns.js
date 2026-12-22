// Zone logic with no DOM in it: cleaning, validating, diffing and encoding.
//
// A record is { host, type, value, ttl, pref }. A row wraps one for editing:
// { rec, orig, deleted }, where orig is the record as loaded, or null if new.

export const AUTO_TTL = 1799; // what Namecheap stores for "Automatic"

export const TYPES = [
	['A', 'A', '192.0.2.10'],
	['AAAA', 'AAAA', '2001:db8::10'],
	['CNAME', 'CNAME', 'target.example.net'],
	['ALIAS', 'ALIAS', 'target.example.net'],
	['TXT', 'TXT', 'Text value'],
	['MX', 'MX', 'mail.example.net'],
	['MXE', 'MXE', '192.0.2.10'],
	['CAA', 'CAA', '0 issue "letsencrypt.org"'],
	['NS', 'NS', 'ns1.example.net'],
	['URL', 'Redirect 302', 'https://example.net/'],
	['URL301', 'Redirect 301', 'https://example.net/'],
	['FRAME', 'Masked frame', 'https://example.net/'],
];
export const typeLabel = (type) => TYPES.find(([t]) => t === type)?.[1] ?? type;
export const typeHint = (type) => TYPES.find(([t]) => t === type)?.[2] ?? '';

export const MAIL_MODES = [
	['NONE', 'Off'],
	['MX', 'Custom MX'],
	['MXE', 'MXE (one IP)'],
	['FWD', 'Email forwarding'],
	['OX', 'Private Email'],
	['GMAIL', 'Google Workspace'],
];
export const mailLabel = (mode) => MAIL_MODES.find(([m]) => m === mode)?.[1] ?? mode;

export const TTLS = [
	[AUTO_TTL, 'Automatic'],
	[60, '1 min'],
	[300, '5 min'],
	[1200, '20 min'],
	[1800, '30 min'],
	[3600, '60 min'],
];
export const ttlLabel = (ttl) => TTLS.find(([t]) => t === ttl)?.[1] ?? `${ttl} s`;

// Registered names are always one label plus the public suffix.
export function splitDomain(domain) {
	const dot = domain.indexOf('.');
	return { SLD: domain.slice(0, dot), TLD: domain.slice(dot + 1) };
}

// Services often hand out full names. "_acme.example.com" typed into Namecheap
// becomes _acme.example.com.example.com, so strip the domain.
export function cleanHost(host, domain) {
	const h = host.trim().toLowerCase().replace(/\.$/, '');
	if (h === '' || h === domain) return '@';
	return h.endsWith(`.${domain}`) ? h.slice(0, -domain.length - 1) : h;
}

export const cleanValue = (value) => value.replace(/[\r\n]+/g, '').trim();

const key = (r) =>
	JSON.stringify([r.host.toLowerCase() || '@', r.type, r.value.replace(/\.$/, ''), r.ttl || AUTO_TTL, r.type === 'MX' ? r.pref : 0]);
export const sameRecord = (a, b) => key(a) === key(b);

export function rowStatus(row) {
	if (!row.orig) return 'new';
	if (row.deleted) return 'deleted';
	return sameRecord(row.rec, row.orig) ? 'same' : 'edited';
}

const HOSTNAME = /^(?=.{1,254}$)([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z0-9-]{2,63}\.?$/i;
const HOST = /^(@|\*|(\*\.)?[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?)*)$/i;
const isIPv4 = (v) => /^\d{1,3}(\.\d{1,3}){3}$/.test(v) && v.split('.').every((n) => Number(n) <= 255 && String(Number(n)) === n);
const isIPv6 = (v) => v.includes(':') && URL.canParse(`http://[${v}]/`);
const isWebUrl = (v) => /^https?:\/\/[^\s]+$/i.test(v) && URL.canParse(v);

function valueProblem({ type, value }) {
	if (!value) return 'Enter a value.';
	switch (type) {
		case 'A':
		case 'MXE':
			return isIPv4(value) ? '' : 'Enter an IPv4 address, like 192.0.2.10.';
		case 'AAAA':
			return isIPv6(value) ? '' : 'Enter an IPv6 address, like 2001:db8::10.';
		case 'CNAME':
		case 'ALIAS':
		case 'MX':
		case 'NS':
			if (/^https?:/i.test(value)) return 'Enter a hostname without http://.';
			if (isIPv4(value)) return `${type} needs a hostname. For an IP address, use an A record.`;
			return HOSTNAME.test(value) ? '' : 'Enter a full hostname, like target.example.net.';
		case 'CAA':
			return /^\d{1,3} (issue|issuewild|iodef) "?[^"]+"?$/.test(value) ? '' : 'Use the form: 0 issue "letsencrypt.org"';
		case 'URL':
		case 'URL301':
		case 'FRAME':
			return isWebUrl(value) ? '' : 'Enter a full address starting with http:// or https://.';
	}
	return '';
}

// Namecheap drops these without an error when the mail setting doesn't match.
export const mailModeFor = { MX: ['MX'], MXE: ['MXE', 'MX'] };

// Returns { error, warning, needsMode } for one row. Untouched rows are never
// blamed for their format: Namecheap already accepted them.
export function checkRow(row, rows, mode) {
	const status = rowStatus(row);
	if (status === 'deleted') return {};
	const { rec } = row;

	if (mailModeFor[rec.type] && !mailModeFor[rec.type].includes(mode)) {
		const need = mailModeFor[rec.type][0];
		return { needsMode: need, error: `Needs Mail set to ${mailLabel(need)}.` };
	}
	if (rec.type === 'MXE' && mode === 'MX') return { warning: 'Kept but not served while Mail is set to Custom MX.' };
	if (status === 'same') return {};

	if (!HOST.test(rec.host)) return { error: 'Use letters, numbers, hyphens and dots. @ means the domain itself.', field: 'host' };
	const problem = valueProblem(rec);
	if (problem) return { error: problem, field: 'value' };
	if (rec.type === 'MX' && !(Number.isInteger(rec.pref) && rec.pref >= 0 && rec.pref <= 255)) {
		return { error: 'Priority must be a whole number from 0 to 255.', field: 'pref' };
	}

	const siblings = rows.filter((r) => r !== row && !r.deleted && r.rec.host === rec.host);
	if (siblings.some((r) => r.rec.type === rec.type && r.rec.value.replace(/\.$/, '') === rec.value.replace(/\.$/, ''))) {
		return { error: 'This record already exists.' };
	}
	if (rec.type === 'CNAME' ? siblings.length : siblings.some((r) => r.rec.type === 'CNAME')) {
		return { warning: `A CNAME can’t share a host with other records, so ${rec.host} may not resolve reliably.` };
	}
	return {};
}

export function changes(rows, mode, baseMode) {
	const out = [];
	if (mode !== baseMode) out.push({ kind: 'mail', before: baseMode, after: mode });
	for (const row of rows) {
		const status = rowStatus(row);
		if (status === 'new') out.push({ kind: 'add', after: row.rec });
		if (status === 'edited') out.push({ kind: 'edit', before: row.orig, after: row.rec });
		if (status === 'deleted') out.push({ kind: 'remove', before: row.orig });
	}
	return out;
}

export const finalRecords = (rows) => rows.filter((r) => !r.deleted).map((r) => r.rec);

export function setHostsParams(domain, records, mode, baseMode) {
	const params = { ...splitDomain(domain) };
	// Left out, Namecheap keeps the current mode. Sent only when it matters, so
	// an unrelated edit can't disturb a mail preset.
	if (mode !== baseMode || records.some((r) => mailModeFor[r.type])) params.EmailType = mode;
	records.forEach((r, i) => {
		const n = i + 1;
		params[`HostName${n}`] = r.host;
		params[`RecordType${n}`] = r.type;
		params[`Address${n}`] = r.value;
		params[`TTL${n}`] = String(r.ttl || AUTO_TTL);
		if (r.type === 'MX') params[`MXPref${n}`] = String(r.pref);
	});
	return params;
}

// Compares two record lists as multisets.
export function compare(expected, actual) {
	const extra = [...actual];
	const missing = expected.filter((r) => {
		const i = extra.findIndex((x) => sameRecord(x, r));
		if (i < 0) return true;
		extra.splice(i, 1);
		return false;
	});
	return { missing, extra };
}

export const sameZone = (a, b) => {
	const { missing, extra } = compare(a.records, b.records);
	return a.mode === b.mode && !missing.length && !extra.length;
};

const hostOrder = (h) => (h === '@' ? '0' : h.startsWith('*') ? `1${h}` : `2${h}`);
export const sortRecords = (records) =>
	[...records].sort((a, b) => hostOrder(a.host).localeCompare(hostOrder(b.host)) || a.type.localeCompare(b.type) || a.pref - b.pref);

export const rowsFrom = (records) => sortRecords(records).map((r) => ({ rec: { ...r }, orig: r, deleted: false }));

// Carries unsaved edits over to a newer copy of the zone.
export function rebase(rows, records) {
	const next = rowsFrom(records);
	const taken = new Set();
	const added = [];
	for (const row of rows) {
		const status = rowStatus(row);
		if (status === 'same') continue;
		const home = row.orig && next.find((r) => !taken.has(r) && sameRecord(r.orig, row.orig));
		if (home) {
			taken.add(home);
			home.rec = { ...row.rec };
			home.deleted = row.deleted;
		} else if (status !== 'deleted') {
			added.push({ rec: { ...row.rec }, orig: null, deleted: false });
		}
	}
	return [...added, ...next];
}

// Turns the current zone into unsaved edits that lead to `target`.
export function rowsToward(records, target) {
	const rows = rowsFrom(records);
	const { missing, extra } = compare(target, records);
	const added = [];
	for (const row of rows) {
		const i = extra.findIndex((r) => sameRecord(r, row.orig));
		if (i < 0) continue;
		extra.splice(i, 1);
		const swap = missing.findIndex((r) => r.host === row.orig.host && r.type === row.orig.type);
		if (swap >= 0) row.rec = { ...missing.splice(swap, 1)[0] };
		else row.deleted = true;
	}
	for (const r of missing) added.push({ rec: { ...r }, orig: null, deleted: false });
	return [...added, ...rows];
}
