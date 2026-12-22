import * as dns from './dns.js';

const $ = (id) => document.getElementById(id);
const side = $('side'),
	main = $('main'),
	bar = $('bar'),
	dialog = $('dialog');

const state = {
	config: null,
	domains: [], // { name, external }
	current: '',
	filter: '',
	recordFilter: '',
	zones: new Map(), // name -> { base: { mode, records, srv }, mode, rows, note, loading, saving, error }
};
const zone = () => state.zones.get(state.current);

// ---------------------------------------------------------------- helpers

function h(tag, props = {}, ...kids) {
	const el = document.createElement(tag);
	for (const [k, v] of Object.entries(props)) {
		if (k === 'spellcheck') {
			el.setAttribute(k, String(v));
			continue;
		}
		if (v == null || v === false) continue;
		if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
		else if (k === 'class') el.className = v;
		else if (k in el) el[k] = v;
		else el.setAttribute(k, v === true ? '' : v);
	}
	el.append(...kids.flat().filter((kid) => kid != null && kid !== false));
	return el;
}
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function copyButton(text) {
	if (!navigator.clipboard) return null; // not available over plain http on a network
	const button = h(
		'button',
		{
			class: 'small',
			onclick: async () => {
				await navigator.clipboard.writeText(text);
				button.textContent = 'Copied';
				setTimeout(() => {
					button.textContent = 'Copy';
				}, 1500);
			},
		},
		'Copy',
	);
	return button;
}

// ---------------------------------------------------------------- Namecheap

// The link namedrop prints ends in #t=<token>. Keep it, and take it out of the address bar.
function takeToken() {
	const token = new URLSearchParams(location.hash.slice(1)).get('t');
	if (!token) return false;
	localStorage.setItem('token', token);
	history.replaceState(null, '', location.pathname);
	return true;
}
const auth = () => ({ Authorization: `Bearer ${localStorage.getItem('token') ?? ''}` });

class ApiError extends Error {
	constructor(message, { code = 0, definite = true } = {}) {
		super(message);
		this.code = code;
		this.definite = definite; // false: the request may have gone through anyway
	}
}
const byTag = (node, name) => [...node.getElementsByTagNameNS('*', name)];

async function call(command, params = {}) {
	let res, text;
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
		throw new ApiError(errors.map((e) => e.textContent.trim()).join(' ') || 'Namecheap reported an error.', {
			code: Number(errors[0]?.getAttribute('Number')),
		});
	}
	return doc;
}

async function fetchDomains() {
	const domains = [];
	for (let page = 1; ; page++) {
		const doc = await call('namecheap.domains.getList', { Page: String(page), PageSize: '100', SortBy: 'NAME' });
		const batch = byTag(doc, 'Domain');
		for (const d of batch) domains.push({ name: d.getAttribute('Name').toLowerCase(), external: d.getAttribute('IsOurDNS') === 'false' });
		if (!batch.length || domains.length >= Number(byTag(doc, 'TotalItems')[0]?.textContent ?? 0)) return domains;
	}
}

async function fetchHosts(domain) {
	const doc = await call('namecheap.domains.dns.getHosts', dns.splitDomain(domain));
	const result = byTag(doc, 'DomainDNSGetHostsResult')[0];
	// An unreadable reply must never look like an empty zone: saving on top of
	// that would delete everything.
	if (!result) throw new ApiError('Namecheap’s reply didn’t include a record list.');
	const records = byTag(result, 'host').map((el) => {
		const rec = {
			host: el.getAttribute('Name'),
			type: el.getAttribute('Type'),
			value: el.getAttribute('Address'),
			ttl: Number(el.getAttribute('TTL')) || dns.AUTO_TTL,
			pref: Number(el.getAttribute('MXPref')) || 0,
			ddns: el.getAttribute('IsDDNSEnabled') === 'true',
		};
		if (!rec.host || !rec.type || rec.value === null) throw new ApiError('Namecheap’s record list has a row this page can’t read.');
		return rec;
	});
	return { mode: result.getAttribute('EmailType') || 'NONE', records };
}

// Separate, undocumented call. null means "couldn't check".
async function fetchSrv(domain) {
	try {
		const doc = await call('namecheap.domains.dns.getsrvrecords', dns.splitDomain(domain));
		return byTag(doc, 'Service').map(({ parentNode: rec }) => {
			const get = (name) => byTag(rec, name)[0]?.textContent.trim() ?? '';
			return `${`${get('Service')}.${get('Protocol')}`.replace('..', '.')}  ${get('Priority')} ${get('Weight')} ${get('Port')} ${get('Target')}`;
		});
	} catch {
		return null;
	}
}

// ---------------------------------------------------------------- history

const historyKey = (domain) =>
	`dns-history:${state.config.demo ? 'demo' : state.config.sandbox ? 'sandbox' : 'live'}:${state.config.account}:${domain}`;
function readHistory(domain) {
	try {
		return JSON.parse(localStorage.getItem(historyKey(domain))) ?? [];
	} catch {
		return [];
	}
}
function pushHistory(domain, { mode, records, srv }) {
	localStorage.setItem(historyKey(domain), JSON.stringify([{ at: Date.now(), mode, records, srv }, ...readHistory(domain)].slice(0, 30)));
}

// ---------------------------------------------------------------- loading and saving

async function loadZone(domain, { keepEdits = false } = {}) {
	const old = state.zones.get(domain);
	const next = { ...old, loading: true, error: null };
	state.zones.set(domain, next);
	render();
	try {
		const [hosts, srv] = await Promise.all([fetchHosts(domain), fetchSrv(domain)]);
		const edits = keepEdits && old?.rows;
		Object.assign(next, {
			base: { ...hosts, srv },
			mode: edits && old.mode !== old.base.mode ? old.mode : hosts.mode,
			rows: edits ? dns.rebase(old.rows, hosts.records) : dns.rowsFrom(hosts.records),
		});
	} catch (err) {
		next.error = err;
	}
	next.loading = false;
	render();
}

async function save(domain) {
	const z = state.zones.get(domain);
	const wanted = dns.finalRecords(z.rows);
	const count = dns.changes(z.rows, z.mode, z.base.mode).length;
	z.saving = true;
	z.note = null;
	render();
	try {
		// setHosts replaces the whole zone, so check nobody else changed it first.
		const fresh = await fetchHosts(domain);
		if (!dns.sameZone(fresh, z.base)) {
			z.rows = dns.rebase(z.rows, fresh.records);
			if (z.mode === z.base.mode) z.mode = fresh.mode;
			z.base = { ...fresh, srv: z.base.srv };
			z.note = {
				kind: 'warn',
				text: 'This domain changed at Namecheap after you opened it, so nothing was saved. Your edits are now on top of the latest records. Review them again before saving.',
			};
			return;
		}
		pushHistory(domain, z.base);

		try {
			const doc = await call('namecheap.domains.dns.setHosts', dns.setHostsParams(domain, wanted, z.mode, z.base.mode));
			if (byTag(doc, 'DomainDNSSetHostsResult')[0]?.getAttribute('IsSuccess')?.toLowerCase() !== 'true')
				throw new ApiError('Namecheap rejected the change without giving a reason.');
		} catch (err) {
			z.note = err.definite
				? { kind: 'bad', text: `Nothing was saved. ${err.message}` }
				: { kind: 'bad', text: `Namecheap didn’t confirm the save, so it may or may not have gone through. ${err.message}`, reload: true };
			return;
		}

		let after, srv;
		try {
			[after, srv] = await Promise.all([fetchHosts(domain), fetchSrv(domain)]);
		} catch (err) {
			z.note = { kind: 'warn', text: `Saved, but the records couldn’t be read back to check. ${err.message}`, reload: true };
			return;
		}
		const { missing, extra } = dns.compare(wanted, after.records);
		const lines = [
			...missing.map((r) => `Sent, not stored: ${describe(r)}`),
			...extra.map((r) => `Stored, not sent: ${describe(r)}`),
			...(srv ? (z.base.srv ?? []).filter((r) => !srv.includes(r)).map((r) => `SRV record gone: ${r}`) : []),
			...wanted
				.filter((r) => r.ddns && after.records.some((a) => dns.sameRecord(a, r) && !a.ddns))
				.map((r) => `Dynamic DNS is now off: ${describe(r)}`),
			...(after.mode !== z.mode ? [`Mail is ${dns.mailLabel(after.mode)}, not ${dns.mailLabel(z.mode)}`] : []),
		];
		z.base = { ...after, srv: srv ?? z.base.srv };
		z.mode = after.mode;
		z.rows = dns.rowsFrom(after.records);
		z.note = lines.length
			? { kind: 'warn', text: 'Saved, but Namecheap’s copy differs from what was sent:', lines }
			: { kind: 'good', text: `Saved ${plural(count, 'change')} and read back to confirm.` };
	} catch (err) {
		z.note = { kind: 'bad', text: `Nothing was saved. ${err.message}` };
	} finally {
		z.saving = false;
		render();
	}
}

// ---------------------------------------------------------------- domains

function pending(name) {
	const z = state.zones.get(name);
	return z?.rows ? dns.changes(z.rows, z.mode, z.base.mode).length : 0;
}

function renderSide() {
	side.hidden = false;
	const list = h('ul');
	const fill = () => {
		const q = state.filter.trim().toLowerCase();
		const shown = state.domains.filter((d) => d.name.includes(q));
		list.replaceChildren(
			...shown.map((d) =>
				h(
					'li',
					{},
					h(
						'button',
						{
							class: 'domain',
							'aria-current': d.name === state.current && 'page',
							title: d.name,
							onclick: () => {
								location.hash = d.name;
							},
						},
						h('span', {}, d.name),
						pending(d.name) ? h('small', { class: 'dirty' }, 'unsaved') : d.external && h('small', {}, 'other DNS'),
					),
				),
			),
		);
		if (!shown.length) list.append(h('li', { class: 'quiet pad' }, 'No match'));
	};
	const input = h('input', {
		class: 'field',
		type: 'search',
		id: 'domain-filter',
		placeholder: `Find in ${plural(state.domains.length, 'domain')}`,
		'aria-label': 'Find a domain',
		title: 'Press / to jump here',
		value: state.filter,
		oninput: () => {
			state.filter = input.value;
			fill();
		},
		onkeydown: (e) => {
			if (e.key === 'Enter') list.querySelector('button')?.click();
		},
	});
	fill();
	const scroll = side.querySelector('ul')?.scrollTop ?? 0;
	const hadFocus = document.activeElement?.id === 'domain-filter';
	side.replaceChildren(
		h('header', {}, input),
		h(
			'select',
			{
				class: 'field',
				'aria-label': 'Domain',
				onchange: (e) => {
					location.hash = e.target.value;
				},
			},
			state.domains.map((d) => h('option', { value: d.name, selected: d.name === state.current }, d.name)),
		),
		list,
		h(
			'footer',
			{},
			h('span', { class: 'grow' }, state.config.account),
			state.config.demo ? h('span', { class: 'tag' }, 'Demo data') : state.config.sandbox && h('span', { class: 'tag' }, 'Sandbox'),
		),
	);
	list.scrollTop = scroll;
	if (hadFocus) input.focus();
}

// ---------------------------------------------------------------- records

const describe = (r) => `${dns.typeLabel(r.type)} ${r.host} ${r.type === 'MX' ? `${r.pref} ` : ''}${r.value}`;

function options(list, value, label) {
	const known = list.some(([v]) => v === value);
	return [...list, ...(known ? [] : [[value, label(value)]])].map(([v, text]) => h('option', { value: v, selected: v === value }, text));
}

// Browsers without field-sizing need the height set by hand.
const autosize = CSS.supports('field-sizing', 'content')
	? () => {}
	: (el) => {
			el.style.height = 'auto';
			el.style.height = `${el.scrollHeight + 2}px`;
		};

function renderRow(z, row) {
	const { rec } = row;
	const update = () => refresh(z);

	const host = h('input', {
		value: rec.host,
		spellcheck: false,
		autocapitalize: 'off',
		autocomplete: 'off',
		'aria-label': 'Host',
		placeholder: '@',
		oninput: () => {
			rec.host = host.value.trim() || '@';
			suffix.hidden = rec.host === '@';
			update();
		},
		onchange: () => {
			rec.host = host.value = dns.cleanHost(host.value, state.current);
			suffix.hidden = rec.host === '@';
			update();
		},
	});
	const suffix = h('span', { hidden: rec.host === '@' }, `.${state.current}`);

	const pref = h('input', {
		value: rec.pref,
		inputMode: 'numeric',
		'aria-label': 'Priority',
		title: 'Priority',
		hidden: rec.type !== 'MX',
		oninput: () => {
			rec.pref = pref.value.trim() === '' ? NaN : Number(pref.value);
			update();
		},
	});
	const value = h('textarea', {
		rows: 1,
		value: rec.value,
		spellcheck: false,
		autocapitalize: 'off',
		'aria-label': 'Value',
		placeholder: dns.typeHint(rec.type),
		onkeydown: (e) => {
			if (e.key === 'Enter') {
				e.preventDefault();
				value.blur();
			}
		},
		oninput: () => {
			rec.value = dns.cleanValue(value.value);
			autosize(value);
			update();
		},
		onchange: () => {
			value.value = rec.value;
			autosize(value);
		},
	});

	const type = h(
		'select',
		{
			'aria-label': 'Type',
			onchange: () => {
				rec.type = type.value;
				pref.hidden = rec.type !== 'MX';
				if (rec.type === 'MX' && !rec.pref) pref.value = rec.pref = 10;
				value.placeholder = dns.typeHint(rec.type);
				update();
			},
		},
		options(
			dns.TYPES.map(([v, label]) => [v, label]),
			rec.type,
			dns.typeLabel,
		),
	);
	const ttl = h(
		'select',
		{
			'aria-label': 'TTL',
			onchange: () => {
				rec.ttl = Number(ttl.value);
				update();
			},
		},
		options(dns.TTLS, rec.ttl, dns.ttlLabel),
	);

	const undo = h(
		'button',
		{
			class: 'plain small',
			onclick: () => {
				Object.assign(row, { rec: { ...row.orig }, deleted: false });
				const fresh = renderRow(z, row);
				row.ui.el.replaceWith(fresh.el);
				row.ui = fresh;
				refresh(z);
				fresh.type.focus();
			},
		},
		'Undo',
	);
	const remove = h(
		'button',
		{
			class: 'plain small',
			'aria-label': 'Delete record',
			onclick: () => {
				if (row.orig) row.deleted = true;
				else {
					z.rows.splice(z.rows.indexOf(row), 1);
					row.ui.el.remove();
				}
				refresh(z);
				if (row.orig) undo.focus();
			},
		},
		'Delete',
	);

	const mark = h('div', { class: 'mark', 'aria-hidden': 'true' });
	const msg = h('p', { class: 'msg' });
	const el = h(
		'li',
		{ class: 'row' },
		h(
			'div',
			{ class: 'cells' },
			mark,
			type,
			h('div', { class: 'host' }, host, suffix),
			h(
				'div',
				{ class: 'value' },
				pref,
				value,
				rec.ddns && h('span', { class: 'tag', title: 'Dynamic DNS is on for this record' }, 'DDNS'),
			),
			ttl,
			h('div', { class: 'acts' }, undo, remove),
		),
		msg,
	);
	return { el, mark, msg, undo, remove, type, host, value, pref, ttl };
}

// Updates marks, messages and the save bar without rebuilding the inputs.
function refresh(z) {
	const q = state.recordFilter.trim().toLowerCase();
	const locked = z.saving || z.loading;
	let errors = 0,
		visible = 0;
	const needs = new Set();
	for (const row of z.rows) {
		const { ui } = row;
		const status = dns.rowStatus(row);
		const check = dns.checkRow(row, z.rows, z.mode);
		if (check.error) errors++;
		if (check.needsMode) needs.add(check.needsMode);
		ui.el.dataset.status = status;
		ui.mark.textContent = { new: '+', edited: '~', deleted: '−', same: '' }[status];
		// Don't scold someone for a record they haven't filled in yet.
		const untouched = status === 'new' && !row.rec.value && check.field === 'value';
		ui.msg.textContent = untouched ? '' : (check.error ?? check.warning ?? '');
		ui.msg.className = `msg ${check.error ? 'error' : 'warning'}`;
		for (const field of ['host', 'value', 'pref']) ui[field].setAttribute('aria-invalid', String(check.field === field && !untouched));
		for (const field of ['type', 'host', 'value', 'pref', 'ttl']) ui[field].disabled = locked || status === 'deleted';
		ui.undo.hidden = status !== 'edited' && status !== 'deleted';
		ui.remove.hidden = status === 'deleted';
		ui.undo.disabled = ui.remove.disabled = locked;
		ui.el.hidden = Boolean(q) && status === 'same' && !describe(row.rec).toLowerCase().includes(q);
		if (!ui.el.hidden) visible++;
	}

	const fix = main.querySelector('.mailfix');
	if (fix) {
		const need = needs.has('MX') ? 'MX' : [...needs][0];
		fix.hidden = !need;
		if (need)
			fix.replaceChildren(
				h('div', {}, `Mail is set to ${dns.mailLabel(z.mode)}, and Namecheap silently drops ${need} records under that setting.`),
				h(
					'button',
					{
						class: 'small',
						onclick: () => {
							z.mode = need;
							renderMain();
						},
					},
					`Switch to ${dns.mailLabel(need)}`,
				),
			);
	}
	const empty = main.querySelector('.empty');
	if (empty) {
		empty.hidden = visible > 0;
		empty.textContent = z.rows.length ? 'No records match.' : 'No records yet.';
	}
	renderBar(z, errors);
	const current = side.querySelector('[aria-current]');
	if (current && Boolean(current.querySelector('.dirty')) !== Boolean(pending(state.current))) renderSide();
}

function renderBar(z, errors) {
	const list = z?.rows ? dns.changes(z.rows, z.mode, z.base.mode) : [];
	bar.hidden = !list.length;
	if (bar.hidden) return;
	const count = (kind) => list.filter((c) => c.kind === kind).length;
	const parts = [
		[count('add'), 'added'],
		[count('edit'), 'edited'],
		[count('remove'), 'removed'],
	]
		.filter(([n]) => n)
		.map(([n, word]) => `${n} ${word}`);
	if (count('mail')) parts.push('mail setting changed');
	bar.replaceChildren(
		h(
			'span',
			{ class: 'grow', role: 'status' },
			z.saving ? 'Saving…' : parts.join(', '),
			errors > 0 && h('span', { class: 'bad' }, ` · ${plural(errors, 'record')} to fix or finish`),
		),
		h(
			'button',
			{
				class: 'plain',
				disabled: z.saving,
				onclick: () => {
					z.rows = dns.rowsFrom(z.base.records);
					z.mode = z.base.mode;
					z.note = null;
					render();
				},
			},
			'Discard',
		),
		h(
			'button',
			{ class: 'primary', id: 'review', disabled: z.saving || errors > 0, title: '⌘S or Ctrl+S', onclick: () => review(z) },
			'Review changes',
		),
	);
}

function addRecord() {
	const z = zone();
	if (!z?.rows || z.saving || z.loading) return;
	const row = { rec: { host: '@', type: 'A', value: '', ttl: dns.AUTO_TTL, pref: 10 }, orig: null, deleted: false };
	z.rows.unshift(row);
	row.ui = renderRow(z, row);
	row.ui.host.value = ''; // the placeholder shows @
	main.querySelector('.rows').prepend(row.ui.el);
	refresh(z);
	row.ui.el.scrollIntoView({ block: 'center' });
	row.ui.type.focus();
}

function renderMain() {
	const z = zone();
	const domain = state.current;
	document.title = domain ? `${domain} · namedrop` : 'namedrop';
	if (!domain) {
		main.replaceChildren(h('p', { class: 'quiet pad' }, state.domains.length ? 'Pick a domain.' : 'This account has no domains.'));
		return renderBar(null);
	}

	const reload = (text = 'Reload') =>
		h(
			'button',
			{
				disabled: z?.loading || z?.saving,
				onclick: () => {
					z.note = null;
					loadZone(domain, { keepEdits: true });
				},
			},
			text,
		);
	if (!z?.rows) {
		const external = z?.error?.code === 2030288 || (z?.error && state.domains.find((d) => d.name === domain)?.external);
		main.replaceChildren(
			h('div', { class: 'head' }, h('h1', {}, domain)),
			z?.error
				? h(
						'div',
						{ class: `note ${external ? '' : 'bad'}` },
						h(
							'div',
							{},
							external
								? 'This domain uses nameservers outside Namecheap, so its records are managed wherever those nameservers are.'
								: errorText(z.error),
						),
						reload('Try again'),
					)
				: h('p', { class: 'quiet pad' }, 'Loading records…'),
		);
		return renderBar(null);
	}

	const search = h('input', {
		class: 'field',
		type: 'search',
		placeholder: 'Filter records',
		'aria-label': 'Filter records',
		value: state.recordFilter,
		oninput: () => {
			state.recordFilter = search.value;
			refresh(z);
		},
	});
	const note = z.error ? { kind: 'bad', text: errorText(z.error) } : z.note;
	for (const row of z.rows) row.ui = renderRow(z, row);

	main.replaceChildren(
		...[
			h(
				'div',
				{ class: 'head' },
				h('h1', {}, domain),
				h(
					'label',
					{},
					'Mail',
					h(
						'select',
						{
							class: 'field',
							disabled: z.saving || z.loading,
							onchange: (e) => {
								z.mode = e.target.value;
								refresh(z);
							},
						},
						options(dns.MAIL_MODES, z.mode, dns.mailLabel),
					),
				),
				h(
					'div',
					{ class: 'tools' },
					search,
					h('button', { onclick: () => showHistory(z), disabled: z.saving || z.loading }, 'History'),
					reload(),
					h('button', { class: 'primary', disabled: z.saving || z.loading, title: 'Press N', onclick: addRecord }, 'Add record'),
				),
			),
			note &&
				h(
					'div',
					{ class: `note ${note.kind}`, role: 'status' },
					h(
						'div',
						{},
						note.text,
						note.lines &&
							h(
								'ul',
								{ class: 'mono' },
								note.lines.map((l) => h('li', {}, l)),
							),
					),
					note.reload && reload(),
					h(
						'button',
						{
							class: 'plain small',
							onclick: () => {
								z.note = z.error = null;
								renderMain();
							},
						},
						'Dismiss',
					),
				),
			h('div', { class: 'note warn mailfix', hidden: true }),
			h(
				'div',
				{ class: 'cols', 'aria-hidden': 'true' },
				['', 'Type', 'Host', 'Value', 'TTL', ''].map((t) => h('span', {}, t)),
			),
			h(
				'ul',
				{ class: 'rows', 'aria-label': 'Records' },
				z.rows.map((r) => r.ui.el),
			),
			h('p', { class: 'quiet pad empty', hidden: true }),
			(z.base.srv === null || z.base.srv.length > 0) &&
				h(
					'section',
					{ class: 'srv' },
					h('h2', {}, 'SRV records'),
					h(
						'p',
						{ class: 'quiet' },
						z.base.srv
							? 'Read-only here. Edit them on Namecheap’s site.'
							: 'Couldn’t be checked. If this domain has any, look at them on Namecheap’s site after saving.',
					),
					z.base.srv &&
						h(
							'ul',
							{ class: 'mono' },
							z.base.srv.map((r) => h('li', {}, r)),
						),
				),
		].filter(Boolean),
	);
	for (const row of z.rows) autosize(row.ui.value);
	refresh(z);
}

// ---------------------------------------------------------------- dialogs

function openDialog(title, ...body) {
	dialog.replaceChildren(h('h2', { id: 'dialog-title' }, title), ...body.filter(Boolean));
	dialog.showModal();
}

function review(z) {
	const list = dns.changes(z.rows, z.mode, z.base.mode);
	const kept = z.rows.filter((r) => dns.rowStatus(r) === 'same').length;
	const part = (before, after) =>
		before === undefined || before === after ? [`${after} `] : [h('span', { class: 'was' }, before), ` ${after} `];
	const text = (r) => `${r.host}  ${r.type === 'MX' ? `${r.pref} ` : ''}${r.value}  ${dns.ttlLabel(r.ttl)}`;
	const line = (c) => {
		if (c.kind === 'mail') return ['~', 'Mail', part(dns.mailLabel(c.before), dns.mailLabel(c.after))];
		if (c.kind === 'add') return ['+', dns.typeLabel(c.after.type), text(c.after)];
		if (c.kind === 'remove') return ['−', dns.typeLabel(c.before.type), text(c.before)];
		const { before: b, after: a } = c;
		const target = (r) => (r.type === 'MX' ? `${r.pref} ${r.value}` : r.value);
		return [
			'~',
			part(dns.typeLabel(b.type), dns.typeLabel(a.type)),
			[part(b.host, a.host), ' ', part(target(b), target(a)), ' ', part(dns.ttlLabel(b.ttl), dns.ttlLabel(a.ttl))].flat(),
		];
	};
	const go = () => {
		dialog.close();
		save(state.current);
	};
	openDialog(
		`Save to ${state.current}?`,
		h(
			'p',
			{ class: 'quiet' },
			dns.finalRecords(z.rows).length
				? `${plural(kept, 'other record')} stay${kept === 1 ? 's' : ''} as is.`
				: 'This removes every record on the domain.',
		),
		h(
			'ul',
			{ class: 'scroll diff' },
			list.map((c) => {
				const [mark, type, value] = line(c);
				return h('li', { class: c.kind }, h('b', {}, mark), h('p', {}, type), h('p', {}, value));
			}),
		),
		h(
			'div',
			{ class: 'actions' },
			h('button', { onclick: () => dialog.close() }, 'Keep editing'),
			h('button', { class: 'primary', autofocus: true, onclick: go }, `Save ${plural(list.length, 'change')}`),
		),
	);
}

function showHistory(z) {
	const items = readHistory(state.current);
	openDialog(
		'History',
		h(
			'p',
			{ class: 'quiet' },
			items.length
				? 'How the domain looked before each save made in this browser. Loading one doesn’t save it: you review the changes first.'
				: 'A copy of the domain is kept in this browser before each save. There are none yet.',
		),
		items.length > 0 &&
			h(
				'ul',
				{ class: 'scroll snaps' },
				items.map((s) =>
					h(
						'li',
						{},
						h(
							'span',
							{ class: 'grow' },
							new Date(s.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }),
							h('span', { class: 'quiet' }, `  ${plural(s.records.length, 'record')}`),
						),
						h(
							'button',
							{
								class: 'small',
								onclick: () => {
									dialog.close();
									z.rows = dns.rowsToward(z.base.records, s.records);
									z.mode = s.mode;
									z.note = null;
									render();
								},
							},
							'Load',
						),
					),
				),
			),
		h('div', { class: 'actions' }, h('button', { onclick: () => dialog.close() }, 'Close')),
	);
}

// ---------------------------------------------------------------- setup

const API_PAGE = 'https://ap.www.namecheap.com/settings/tools/apiaccess/';

function errorText(err) {
	if (err.code === 1011150)
		return `Namecheap doesn’t accept requests from this IP address${state.config.ip ? ` (${state.config.ip})` : ''}. Whitelist it under Profile > Tools > API Access. Namecheap said: ${err.message}`;
	return err.message;
}

function renderSetup(error) {
	const { config } = state;
	side.hidden = bar.hidden = true;
	main.replaceChildren(
		h(
			'div',
			{ class: 'setup' },
			h('h1', {}, 'Connect your Namecheap account'),
			h('p', { class: 'quiet' }, 'Your key stays on this computer and is only ever sent to Namecheap.'),
			error && h('div', { class: 'note bad', role: 'alert' }, h('div', {}, errorText(error))),
			h(
				'ol',
				{},
				h(
					'li',
					{},
					h('h2', {}, 'Turn on API access'),
					h(
						'p',
						{},
						'In Namecheap, open ',
						h('a', { href: API_PAGE, target: '_blank', rel: 'noreferrer' }, 'Profile > Tools > API Access'),
						'. Namecheap asks for 20 domains, a $50 balance, or $50 spent in the last two years.',
					),
				),
				h(
					'li',
					{},
					h('h2', {}, 'Whitelist this computer’s IP address'),
					config.ip
						? h('div', { class: 'copy' }, h('code', {}, config.ip), copyButton(config.ip))
						: h('p', {}, 'It couldn’t be detected. Look up your public IPv4 address and whitelist that.'),
				),
				h(
					'li',
					{},
					h('h2', {}, 'Add your username and key'),
					h('p', {}, 'Run this in a terminal:'),
					h('div', { class: 'copy' }, h('code', {}, 'namedrop login'), copyButton('namedrop login')),
				),
			),
			h('button', { class: 'primary', onclick: start }, 'Connect'),
		),
	);
}

// ---------------------------------------------------------------- startup

function render() {
	renderSide();
	renderMain();
}

function openFromHash() {
	const name = decodeURIComponent(location.hash.slice(1));
	const known = state.domains.some((d) => d.name === name);
	if (name !== state.current) state.recordFilter = '';
	state.current = known ? name : '';
	if (known && !state.zones.has(name)) loadZone(name);
	else render();
}

async function start() {
	main.replaceChildren(h('p', { class: 'quiet pad' }, 'Loading your domains…'));
	side.hidden = true;
	try {
		const res = await fetch('/config', { headers: auth() });
		if (res.status === 401) {
			main.replaceChildren(
				h(
					'p',
					{ class: 'pad' },
					'Open the link namedrop printed in its terminal. It ends in #t= and a code, and changes each time namedrop starts.',
				),
			);
			return;
		}
		state.config = await res.json();
	} catch {
		main.replaceChildren(h('p', { class: 'pad' }, 'The local server isn’t answering. Start namedrop again, then reload this page.'));
		return;
	}
	if (!state.config.ready) return renderSetup();
	try {
		state.domains = await fetchDomains();
	} catch (err) {
		return renderSetup(err);
	}
	if (!location.hash && state.domains.length) {
		const first = state.domains.find((d) => !d.external) ?? state.domains[0];
		history.replaceState(null, '', `#${first.name}`);
	}
	openFromHash();
}

addEventListener('hashchange', () => {
	if (takeToken()) location.reload();
	else if (state.config?.ready) openFromHash();
});
addEventListener('beforeunload', (e) => {
	if ([...state.zones.keys()].some(pending)) e.preventDefault();
});
addEventListener('keydown', (e) => {
	if (dialog.open) return;
	if ((e.metaKey || e.ctrlKey) && e.key === 's') {
		e.preventDefault();
		document.activeElement?.blur(); // commit the field being edited
		if (!bar.hidden) $('review')?.click();
		return;
	}
	if (e.metaKey || e.ctrlKey || e.altKey || e.target.closest?.('input, textarea, select')) return;
	if (e.key === '/') {
		e.preventDefault();
		$('domain-filter')?.focus();
	}
	if (e.key === 'n') {
		e.preventDefault();
		addRecord();
	}
});

takeToken();
start();
