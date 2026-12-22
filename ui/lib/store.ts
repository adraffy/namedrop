// The page's state, and everything that changes it: loading, editing and saving zones.

import { useSyncExternalStore } from 'react';
import * as dns from './dns.ts';
import {
	type ApiError,
	type Config,
	type Domain,
	fetchConfig,
	fetchDomains,
	fetchHosts,
	fetchSrv,
	setHosts,
	toApiError,
} from './namecheap.ts';

export type Base = dns.Hosts & { srv: string[] | null };
export type Note = {
	kind: 'plain' | 'good' | 'warn' | 'bad';
	text: string;
	lines?: string[];
	/** The zone before the last save, for undoing it. */
	before?: dns.Hosts;
	/** What was sent, when it isn't known whether it was saved. Reloading finds out. */
	sent?: dns.Hosts;
};
export type LoadedZone = { base: Base; mode: string; rows: dns.Row[]; busy: '' | 'loading' | 'saving'; note?: Note; error?: ApiError };
export type Zone = LoadedZone | { base?: undefined; busy: '' | 'loading'; error?: ApiError };

type State = {
	screen: 'loading' | 'no-token' | 'no-server' | 'setup' | 'ready';
	config: Config;
	setupError?: ApiError;
	domains: Domain[];
	current: string;
	zones: Record<string, Zone>;
	sort: dns.Sort;
};

let state: State = {
	screen: 'loading',
	config: { ready: false, demo: false, sandbox: false, account: '', ip: '' },
	domains: [],
	current: '',
	zones: {},
	sort: { by: 'host', desc: false },
};
const listeners = new Set<() => void>();
const subscribe = (fn: () => void) => {
	listeners.add(fn);
	return () => void listeners.delete(fn);
};
function set(patch: Partial<State>) {
	state = { ...state, ...patch };
	for (const fn of listeners) fn();
}
export const getState = () => state;
export const useStore = () => useSyncExternalStore(subscribe, getState);

const setZone = (domain: string, zone: Zone) => set({ zones: { ...state.zones, [domain]: zone } });

/** Changes a zone that has loaded; does nothing to one that hasn't. */
function patchZone(domain: string, patch: (zone: LoadedZone) => Partial<LoadedZone>) {
	const zone = state.zones[domain];
	if (zone?.base) setZone(domain, { ...zone, ...patch(zone) });
}

export function zoneChanges(zone?: Zone) {
	return zone?.base ? dns.changes(zone.rows, zone.mode, zone.base.mode) : [];
}
export const hasUnsaved = () => Object.values(state.zones).some((z) => zoneChanges(z).length > 0);

// ---------------------------------------------------------------- starting up

export async function start() {
	set({ screen: 'loading', setupError: undefined });
	try {
		const config = await fetchConfig();
		if (!config) return set({ screen: 'no-token' });
		set({ config });
	} catch {
		return set({ screen: 'no-server' });
	}
	if (!state.config.ready) return set({ screen: 'setup' });
	try {
		set({ domains: await fetchDomains() });
	} catch (err) {
		return set({ screen: 'setup', setupError: toApiError(err) });
	}
	const first = state.domains.find((d) => !d.external) ?? state.domains[0];
	if (!location.hash && first) history.replaceState(null, '', `#${first.name}`);
	set({ screen: 'ready' });
	openFromHash();
}

export function openFromHash() {
	const name = decodeURIComponent(location.hash.slice(1));
	const current = state.domains.some((d) => d.name === name) ? name : '';
	set({ current });
	if (current && !state.zones[current]) loadZone(current);
}

// ---------------------------------------------------------------- loading and editing

/** Loads a zone, or reloads it with any unsaved edits carried over. */
export async function loadZone(domain: string) {
	const old = state.zones[domain];
	const note = old?.base && (old.note?.before || old.note?.sent) ? old.note : undefined;
	setZone(domain, old?.base ? { ...old, busy: 'loading', error: undefined, note } : { busy: 'loading' });
	try {
		const [hosts, srv] = await Promise.all([fetchHosts(domain), fetchSrv(domain)]);
		setZone(domain, {
			base: { ...hosts, srv },
			mode: old?.base && old.mode !== old.base.mode ? old.mode : hosts.mode,
			rows: old?.base ? dns.rebase(old.rows, hosts.records) : dns.rowsFrom(hosts.records),
			busy: '',
			note,
			...(old?.base && note?.sent && settle(old, note.sent, hosts)),
		});
	} catch (err) {
		const error = toApiError(err);
		setZone(domain, old?.base ? { ...old, busy: '', note, error } : { busy: '', error });
	}
}

/** Works out from the records whether an unconfirmed save went through. */
function settle(old: LoadedZone, sent: dns.Hosts, now: dns.Hosts): Partial<LoadedZone> {
	const before = old.base;
	if (dns.sameZone(now, sent)) {
		return {
			mode: old.mode,
			rows: dns.rowsToward(now.records, dns.finalRecords(old.rows)), // keeps anything edited since
			note: { kind: 'good', text: 'The save did go through.', before },
		};
	}
	return {
		note: dns.sameZone(now, before)
			? { kind: 'warn', text: 'The save hasn’t gone through. Your edits are still here, unsaved.' }
			: { kind: 'warn', text: 'The records match neither what you had nor what was sent. Check them before saving again.', before },
	};
}

export const editRecord = (domain: string, id: number, patch: Partial<dns.Rec>) =>
	patchZone(domain, (z) => ({ rows: z.rows.map((r) => (r.id === id ? { ...r, rec: { ...r.rec, ...patch } } : r)) }));

/** Puts one record back to how it was loaded. */
export const undoRecord = (domain: string, id: number) =>
	patchZone(domain, (z) => ({ rows: z.rows.map((r) => (r.id === id && r.orig ? { ...r, rec: { ...r.orig }, deleted: false } : r)) }));

/** Marks a record for deletion; a new one just goes away. */
export const deleteRecord = (domain: string, id: number) =>
	patchZone(domain, (z) => ({ rows: z.rows.filter((r) => r.id !== id || r.orig).map((r) => (r.id === id ? { ...r, deleted: true } : r)) }));

/** Returns the new row's id, or 0 if the zone isn't ready for one. */
export function addRecord(domain: string) {
	const zone = state.zones[domain];
	if (!zone?.base || zone.busy) return 0;
	const row = dns.makeRow({ host: '@', type: 'A', value: '', ttl: dns.AUTO_TTL, pref: 10 });
	patchZone(domain, (z) => ({ rows: [row, ...z.rows] }));
	return row.id;
}

export const setMode = (domain: string, mode: string) => patchZone(domain, () => ({ mode }));
export const setSort = (sort: dns.Sort) => set({ sort });
export const dismissNote = (domain: string) => patchZone(domain, () => ({ note: undefined, error: undefined }));
export const discard = (domain: string) =>
	patchZone(domain, (z) => ({
		rows: dns.rowsFrom(z.base.records),
		mode: z.base.mode,
		note: z.note?.before && { kind: 'plain', text: 'Edits discarded. Your last save is still in place.', before: z.note.before },
	}));

/** Brings back the records from before the last save, as unsaved edits. */
export const undoSave = (domain: string, before: dns.Hosts) =>
	patchZone(domain, (z) => ({
		rows: dns.rowsToward(z.base.records, before.records),
		mode: before.mode,
		note: { kind: 'plain', text: 'These edits undo your last save. Review and save them to finish.', before },
	}));

// ---------------------------------------------------------------- saving

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const describe = (r: dns.Rec) => `${dns.typeLabel(r.type)} ${r.host} ${r.type === 'MX' ? `${r.pref} ` : ''}${r.value}`;

export async function save(domain: string) {
	const zone = state.zones[domain];
	if (!zone?.base || zone.busy) return;
	patchZone(domain, () => ({ busy: 'saving', note: undefined, error: undefined }));
	try {
		const result = await write(domain, zone);
		patchZone(domain, () => ({ ...result, busy: '' }));
	} catch (err) {
		patchZone(domain, () => ({ busy: '', note: { kind: 'bad', text: `Nothing was saved. ${toApiError(err).message}` } }));
	}
}

/** Resolves to what to change in the zone afterwards. Throws only if nothing was sent. */
async function write(domain: string, { base, rows, mode }: LoadedZone): Promise<Partial<LoadedZone>> {
	const wanted = dns.finalRecords(rows);
	const sent = { mode, records: wanted };
	const count = dns.changes(rows, mode, base.mode).length;

	// setHosts replaces the whole zone, so check nobody else changed it first.
	const fresh = await fetchHosts(domain);
	if (!dns.sameZone(fresh, base)) {
		return {
			base: { ...fresh, srv: base.srv },
			rows: dns.rebase(rows, fresh.records),
			mode: mode === base.mode ? fresh.mode : mode,
			note: {
				kind: 'warn',
				text: 'This domain changed at Namecheap after you opened it, so nothing was saved. Your edits are now on top of the latest records. Review them again before saving.',
			},
		};
	}

	try {
		await setHosts(dns.setHostsParams(domain, wanted, mode, base.mode));
	} catch (err) {
		const { definite, message } = toApiError(err);
		return {
			note: definite
				? { kind: 'bad', text: `Nothing was saved. ${message}` }
				: {
						kind: 'bad',
						text: `Namecheap didn’t confirm the save, so it may or may not have gone through. ${message} Reload to find out.`,
						sent,
					},
		};
	}

	let after: dns.Hosts, srv: string[] | null;
	try {
		[after, srv] = await Promise.all([fetchHosts(domain), fetchSrv(domain)]);
	} catch (err) {
		return {
			note: { kind: 'warn', text: `Saved, but the records couldn’t be read back to check. ${toApiError(err).message}`, sent },
		};
	}
	const { missing, extra } = dns.compare(wanted, after.records);
	const lines = [
		...missing.map((r) => `Sent, not stored: ${describe(r)}`),
		...extra.map((r) => `Stored, not sent: ${describe(r)}`),
		...(srv ? (base.srv ?? []).filter((r) => !srv.includes(r)).map((r) => `SRV record gone: ${r}`) : []),
		...wanted
			.filter((r) => r.ddns && after.records.some((a) => dns.sameRecord(a, r) && !a.ddns))
			.map((r) => `Dynamic DNS is now off: ${describe(r)}`),
		...(after.mode !== mode ? [`Mail is ${dns.mailLabel(after.mode)}, not ${dns.mailLabel(mode)}`] : []),
	];
	return {
		base: { ...after, srv: srv ?? base.srv },
		mode: after.mode,
		rows: dns.rowsFrom(after.records),
		note: lines.length
			? { kind: 'warn', text: 'Saved, but Namecheap’s copy differs from what was sent:', lines, before: base }
			: { kind: 'good', text: `Saved ${plural(count, 'change')} and read back to confirm.`, before: base },
	};
}
