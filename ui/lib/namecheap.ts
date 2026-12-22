// Calls to Namecheap, through the local server, and reading its XML.

import { AUTO_TTL, type Hosts, splitDomain } from './dns.ts';

export type Config = { ready: boolean; demo: boolean; sandbox: boolean; account: string; ip: string };
export type Domain = { name: string; external: boolean };

/** The link namedrop prints ends in #t=<token>. Keep it, and take it out of the address bar. */
export function takeToken() {
	const token = new URLSearchParams(location.hash.slice(1)).get('t');
	if (!token) return false;
	localStorage.setItem('token', token);
	history.replaceState(null, '', location.pathname);
	return true;
}
const auth = () => ({ Authorization: `Bearer ${localStorage.getItem('token') ?? ''}` });

/** The local server's settings, or null if this page's token is missing or out of date. */
export async function fetchConfig(): Promise<Config | null> {
	const res = await fetch('/config', { headers: auth() });
	return res.status === 401 ? null : res.json();
}

export class ApiError extends Error {
	code: number;
	/** false: the request may have gone through anyway */
	definite: boolean;
	constructor(message: string, { code = 0, definite = true } = {}) {
		super(message);
		this.code = code;
		this.definite = definite;
	}
}
export const toApiError = (err: unknown) =>
	err instanceof ApiError ? err : new ApiError(err instanceof Error ? err.message : String(err));

const byTag = (node: Document | Element, name: string) => [...node.getElementsByTagNameNS('*', name)];

async function call(command: string, params: Record<string, string> = {}) {
	let res: Response, text: string;
	try {
		res = await fetch('/api', {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', ...auth() },
			body: JSON.stringify({ command, params }),
		});
		text = await res.text();
	} catch {
		throw new ApiError('The local server isn’t answering. Is namedrop still running?', { definite: false });
	}
	if (res.status === 401) {
		throw new ApiError('namedrop was restarted, so this page’s link is out of date. Open the new link from its terminal.');
	}
	if (!res.ok) {
		let message = `The local server answered with HTTP ${res.status}.`;
		try {
			message = JSON.parse(text).error;
		} catch {
			/* keep the default */
		}
		throw new ApiError(message, { definite: res.status !== 502 });
	}
	const doc = new DOMParser().parseFromString(text, 'application/xml');
	const root = doc.documentElement;
	if (root.localName !== 'ApiResponse') throw new ApiError('Namecheap sent a reply this page can’t read.', { definite: false });
	if (root.getAttribute('Status') !== 'OK') {
		const errors = byTag(doc, 'Error');
		throw new ApiError(errors.map((e) => e.textContent?.trim()).join(' ') || 'Namecheap reported an error.', {
			code: Number(errors[0]?.getAttribute('Number')),
		});
	}
	return doc;
}

export async function fetchDomains() {
	const domains: Domain[] = [];
	for (let page = 1; ; page++) {
		const doc = await call('namecheap.domains.getList', { Page: String(page), PageSize: '100', SortBy: 'NAME' });
		const batch = byTag(doc, 'Domain');
		for (const d of batch) {
			domains.push({ name: (d.getAttribute('Name') ?? '').toLowerCase(), external: d.getAttribute('IsOurDNS') === 'false' });
		}
		if (!batch.length || domains.length >= Number(byTag(doc, 'TotalItems')[0]?.textContent ?? 0)) return domains;
	}
}

export async function fetchHosts(domain: string): Promise<Hosts> {
	const doc = await call('namecheap.domains.dns.getHosts', splitDomain(domain));
	const result = byTag(doc, 'DomainDNSGetHostsResult')[0];
	// An unreadable reply must never look like an empty zone: saving on top of
	// that would delete everything.
	if (!result) throw new ApiError('Namecheap’s reply didn’t include a record list.');
	const records = byTag(result, 'host').map((el) => {
		const host = el.getAttribute('Name');
		const type = el.getAttribute('Type');
		const value = el.getAttribute('Address');
		if (!host || !type || value === null) throw new ApiError('Namecheap’s record list has a row this page can’t read.');
		return {
			host,
			type,
			value,
			ttl: Number(el.getAttribute('TTL')) || AUTO_TTL,
			pref: Number(el.getAttribute('MXPref')) || 0,
			ddns: el.getAttribute('IsDDNSEnabled') === 'true',
		};
	});
	return { mode: result.getAttribute('EmailType') || 'NONE', records };
}

/** SRV records, from a separate, undocumented call. null means "couldn't check". */
export async function fetchSrv(domain: string): Promise<string[] | null> {
	try {
		const doc = await call('namecheap.domains.dns.getsrvrecords', splitDomain(domain));
		return byTag(doc, 'Service').map(({ parentNode }) => {
			const get = (name: string) => byTag(parentNode as Element, name)[0]?.textContent?.trim() ?? '';
			return `${`${get('Service')}.${get('Protocol')}`.replace('..', '.')}  ${get('Priority')} ${get('Weight')} ${get('Port')} ${get('Target')}`;
		});
	} catch {
		return null;
	}
}

/** Replaces the whole zone. */
export async function setHosts(params: Record<string, string>) {
	const doc = await call('namecheap.domains.dns.setHosts', params);
	if (byTag(doc, 'DomainDNSSetHostsResult')[0]?.getAttribute('IsSuccess')?.toLowerCase() !== 'true')
		throw new ApiError('Namecheap rejected the change without giving a reason.');
}
