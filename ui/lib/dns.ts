// Zone logic with no DOM in it: cleaning, validating, diffing and encoding.
//
// A row wraps a record for editing. orig is the record as loaded, or null if new.

export type Rec = { host: string; type: string; value: string; ttl: number; pref: number; ddns?: boolean };
export type Row = { id: number; rec: Rec; orig: Rec | null; deleted: boolean };
export type Hosts = { mode: string; records: Rec[] };
export type Status = 'same' | 'new' | 'edited' | 'deleted';
export type Check = { error?: string; warning?: string; field?: 'host' | 'value' | 'pref'; needsMode?: string };
export type Change =
	| { kind: 'mail'; before: string; after: string }
	| { kind: 'add'; after: Rec }
	| { kind: 'edit'; before: Rec; after: Rec }
	| { kind: 'remove'; before: Rec };
/** A value and its label. */
export type Option<T = string> = [T, string];

let lastId = 0;
export const makeRow = (rec: Rec, orig: Rec | null = null): Row => ({ id: ++lastId, rec: { ...rec }, orig, deleted: false });

export const AUTO_TTL = 1799; // what Namecheap stores for "Automatic"

export const TYPES: [string, string, string][] = [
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
export const typeLabel = (type: string) => TYPES.find(([t]) => t === type)?.[1] ?? type;
export const typeHint = (type: string) => TYPES.find(([t]) => t === type)?.[2] ?? '';

export const MAIL_MODES: Option[] = [
	['NONE', 'Off'],
	['MX', 'Custom MX'],
	['MXE', 'MXE (one IP)'],
	['FWD', 'Email forwarding'],
	['OX', 'Private Email'],
	['GMAIL', 'Google Workspace'],
];
export const mailLabel = (mode: string) => MAIL_MODES.find(([m]) => m === mode)?.[1] ?? mode;

export const TTLS: Option<number>[] = [
	[AUTO_TTL, 'Automatic'],
	[60, '1 min'],
	[300, '5 min'],
	[1200, '20 min'],
	[1800, '30 min'],
	[3600, '60 min'],
];
export const ttlLabel = (ttl: number) => TTLS.find(([t]) => t === ttl)?.[1] ?? `${ttl} s`;

// Registered names are always one label plus the public suffix.
export function splitDomain(domain: string) {
	const dot = domain.indexOf('.');
	return { SLD: domain.slice(0, dot), TLD: domain.slice(dot + 1) };
}

// Services often hand out full names. "_acme.example.com" typed into Namecheap
// becomes _acme.example.com.example.com, so strip the domain.
export function cleanHost(host: string, domain: string) {
	const h = host.trim().toLowerCase().replace(/\.$/, '');
	if (h === '' || h === domain) return '@';
	return h.endsWith(`.${domain}`) ? h.slice(0, -domain.length - 1) : h;
}

export const cleanValue = (value: string) => value.replace(/[\r\n]+/g, '').trim();

const key = (r: Rec) =>
	JSON.stringify([r.host.toLowerCase() || '@', r.type, r.value.replace(/\.$/, ''), r.ttl || AUTO_TTL, r.type === 'MX' ? r.pref : 0]);
export const sameRecord = (a: Rec, b: Rec) => key(a) === key(b);

export function rowStatus(row: Row): Status {
	if (!row.orig) return 'new';
	if (row.deleted) return 'deleted';
	return sameRecord(row.rec, row.orig) ? 'same' : 'edited';
}

// Where the setting names are in a value that holds several settings.
const SPF_NAMES = /(?<=^"?|\s)[+~?-]?(?:v|all|include|a|mx|ptr|ip4|ip6|exists|redirect|exp)(?=[:=/\s"]|$)/gi;
const TAG_NAMES = /(?<=^"?\s*|;\s*)[a-z][a-z0-9_-]*(?=\s*=)/gi; // DKIM, DMARC: v=DMARC1; p=none
const TOKEN_NAME = /(?<=^"?)[a-z][a-z0-9_.-]*(?==[^=\s"])/gi; // google-site-verification=…, but not base64's trailing =
const CAA_NAME = /(?<=^\d+ )[a-z]+/gi;

/** Splits a TXT or CAA value into [text, whether it's a setting's name]. Joined, the pieces are the value. */
export function valueParts({ type, value }: Rec): [string, boolean][] {
	let names: RegExp;
	if (type === 'CAA') names = CAA_NAME;
	else if (type !== 'TXT') return [[value, false]];
	else if (/^"?v=spf1(\s|"|$)/i.test(value)) names = SPF_NAMES;
	else names = /^"?\s*[a-z][a-z0-9_-]*\s*=[^;]*;/i.test(value) ? TAG_NAMES : TOKEN_NAME;

	const parts: [string, boolean][] = [];
	let end = 0;
	for (const { 0: name, index } of value.matchAll(names)) {
		if (index > end) parts.push([value.slice(end, index), false]);
		parts.push([name, true]);
		end = index + name.length;
	}
	if (end < value.length) parts.push([value.slice(end), false]);
	return parts;
}

const HOSTNAME = /^(?=.{1,254}$)([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z0-9-]{2,63}\.?$/i;
const HOST = /^(@|\*|(\*\.)?[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?(\.[a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?)*)$/i;
const isIPv4 = (v: string) => /^\d{1,3}(\.\d{1,3}){3}$/.test(v) && v.split('.').every((n) => Number(n) <= 255 && String(Number(n)) === n);
const isIPv6 = (v: string) => v.includes(':') && URL.canParse(`http://[${v}]/`);
const isWebUrl = (v: string) => /^https?:\/\/[^\s]+$/i.test(v) && URL.canParse(v);

function valueProblem({ type, value }: Rec) {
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
export const mailModeFor: Record<string, [string, ...string[]]> = { MX: ['MX'], MXE: ['MXE', 'MX'] };

// Returns { error, warning, needsMode } for one row. Untouched rows are never
// blamed for their format: Namecheap already accepted them.
export function checkRow(row: Row, rows: Row[], mode: string): Check {
	const status = rowStatus(row);
	if (status === 'deleted') return {};
	const { rec } = row;

	const modes = mailModeFor[rec.type];
	if (modes && !modes.includes(mode)) {
		const need = modes[0];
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

export function changes(rows: Row[], mode: string, baseMode: string) {
	const out: Change[] = [];
	if (mode !== baseMode) out.push({ kind: 'mail', before: baseMode, after: mode });
	for (const row of rows) {
		if (!row.orig) {
			out.push({ kind: 'add', after: row.rec });
			continue;
		}
		const status = rowStatus(row);
		if (status === 'edited') out.push({ kind: 'edit', before: row.orig, after: row.rec });
		if (status === 'deleted') out.push({ kind: 'remove', before: row.orig });
	}
	return out;
}

export const finalRecords = (rows: Row[]) => rows.filter((r) => !r.deleted).map((r) => r.rec);

export function setHostsParams(domain: string, records: Rec[], mode: string, baseMode: string) {
	const params: Record<string, string> = { ...splitDomain(domain) };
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
export function compare(expected: Rec[], actual: Rec[]) {
	const extra = [...actual];
	const missing = expected.filter((r) => {
		const i = extra.findIndex((x) => sameRecord(x, r));
		if (i < 0) return true;
		extra.splice(i, 1);
		return false;
	});
	return { missing, extra };
}

export const sameZone = (a: Hosts, b: Hosts) => {
	const { missing, extra } = compare(a.records, b.records);
	return a.mode === b.mode && !missing.length && !extra.length;
};

const hostOrder = (h: string) => (h === '@' ? '0' : h.startsWith('*') ? `1${h}` : `2${h}`);
export const sortRecords = (records: Rec[]) =>
	[...records].sort((a, b) => hostOrder(a.host).localeCompare(hostOrder(b.host)) || a.type.localeCompare(b.type) || a.pref - b.pref);

export type SortKey = 'type' | 'host' | 'value' | 'ttl';
export type Sort = { by: SortKey; desc: boolean };

const natural = new Intl.Collator('en', { numeric: true }); // 10.0.0.2 before 10.0.0.10
const SORTS: Record<SortKey, (a: Rec, b: Rec) => number> = {
	type: (a, b) => natural.compare(typeLabel(a.type), typeLabel(b.type)),
	host: (a, b) => hostOrder(a.host).localeCompare(hostOrder(b.host)),
	value: (a, b) => natural.compare(a.value, b.value),
	ttl: (a, b) => (a.ttl === AUTO_TTL ? 0 : a.ttl) - (b.ttl === AUTO_TTL ? 0 : b.ttl), // Automatic first, as in the menu
};

/** Orders rows by their saved values, so a row doesn't move while it's edited. New rows stay on top. */
export function sortRows(rows: Row[], { by, desc }: Sort) {
	const saved = new Map(rows.flatMap((row) => (row.orig ? [[row.orig, row] as const] : [])));
	const sorted = sortRecords([...saved.keys()]).sort((a, b) => SORTS[by](a, b) * (desc ? -1 : 1));
	return [...rows.filter((row) => !row.orig), ...sorted.flatMap((rec) => saved.get(rec) ?? [])];
}

export const rowsFrom = (records: Rec[]) => sortRecords(records).map((r) => makeRow(r, r));

// Carries unsaved edits over to a newer copy of the zone.
export function rebase(rows: Row[], records: Rec[]) {
	const next = rowsFrom(records);
	const taken = new Set<Row>();
	const added: Row[] = [];
	for (const row of rows) {
		const status = rowStatus(row);
		if (status === 'same') continue;
		const { orig } = row;
		const home = orig && next.find((r) => r.orig && !taken.has(r) && sameRecord(r.orig, orig));
		if (home) {
			taken.add(home);
			home.rec = { ...row.rec };
			home.deleted = row.deleted;
			home.id = row.id;
		} else if (status !== 'deleted' && !next.some((r) => r.orig && sameRecord(r.orig, row.rec))) {
			added.push({ ...row, orig: null });
		}
	}
	return [...added, ...next];
}

// Turns the current zone into unsaved edits that lead to `target`.
export function rowsToward(records: Rec[], target: Rec[]) {
	const rows = rowsFrom(records);
	const { missing, extra } = compare(target, records);
	for (const row of rows) {
		const { rec } = row; // untouched so far, so the same as orig
		const i = extra.findIndex((r) => sameRecord(r, rec));
		if (i < 0) continue;
		extra.splice(i, 1);
		const swap = missing.findIndex((r) => r.host === rec.host && r.type === rec.type);
		const [match] = swap < 0 ? [] : missing.splice(swap, 1);
		if (match) row.rec = { ...match };
		else row.deleted = true;
	}
	return [...missing.map((r) => makeRow(r)), ...rows];
}
