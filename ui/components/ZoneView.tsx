import { ExternalLink, History, Plus, RefreshCw } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import * as dns from '../lib/dns.ts';
import { describe, dismissNote, type LoadedZone, loadZone, setMode, useStore, type Zone } from '../lib/store.ts';
import { Choice } from './Choice.tsx';
import { Notice } from './Notice.tsx';
import { RecordRow, ROW_GRID } from './RecordRow.tsx';
import { errorText } from './Setup.tsx';

type Props = { zone?: Zone; newRow: number; onAdd: () => void; onHistory: () => void };

export function ZoneView({ zone, ...props }: Props) {
	const { current: domain, domains, config } = useStore();
	if (!domain) return <p className="p-8 text-muted-foreground">{domains.length ? 'Pick a domain.' : 'This account has no domains.'}</p>;
	if (zone?.base) return <Records domain={domain} zone={zone} {...props} />;

	const error = zone?.error;
	const external = error && (error.code === 2030288 || domains.find((d) => d.name === domain)?.external);
	return (
		<>
			<header className="px-3.5 py-3.5 wide:px-6">
				<Title domain={domain} />
			</header>
			{error ? (
				<Notice
					tone={external ? 'plain' : 'bad'}
					actions={
						<Button variant="outline" size="sm" onClick={() => loadZone(domain)}>
							Try again
						</Button>
					}
				>
					{external
						? 'This domain uses nameservers outside Namecheap, so its records are managed wherever those nameservers are.'
						: errorText(error, config.ip)}
				</Notice>
			) : (
				<p className="px-3.5 py-6 text-muted-foreground wide:px-6">Loading records…</p>
			)}
		</>
	);
}

/** The domain, linked to its website. Plain http, because Namecheap's own redirects don't answer https. */
function Title({ domain }: { domain: string }) {
	return (
		<h1 className="flex w-full items-center gap-2.5 text-xl leading-8 font-semibold wide:w-auto">
			<img src="/icon.svg" alt="" className="size-7 shrink-0" />
			<a
				href={`http://${domain}`}
				target="_blank"
				rel="noreferrer"
				title={`Open ${domain} in a new tab`}
				className="group flex min-w-0 items-center gap-1.5 rounded-sm outline-none hover:underline hover:decoration-primary hover:underline-offset-4 focus-visible:ring-[3px] focus-visible:ring-ring/50"
			>
				<span className="min-w-0 wrap-anywhere">{domain}</span>
				<ExternalLink aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-hover:text-primary" />
			</a>
		</h1>
	);
}

function Records({ domain, zone, newRow, onAdd, onHistory }: { domain: string; zone: LoadedZone } & Props) {
	const { config } = useStore();
	const [filter, setFilter] = useState('');
	const { rows, mode, base } = zone;
	const busy = Boolean(zone.busy);
	const note = zone.error ? { kind: 'bad' as const, text: errorText(zone.error, config.ip) } : zone.note;

	const q = filter.trim().toLowerCase();
	const checked = rows.map((row) => ({ row, check: dns.checkRow(row, rows, mode) }));
	const shown = checked.filter(({ row }) => !q || dns.rowStatus(row) !== 'same' || describe(row.rec).toLowerCase().includes(q));
	const needs = checked.flatMap(({ check }) => check.needsMode ?? []);
	const need = needs.includes('MX') ? 'MX' : needs[0];

	const reload = (
		<Button variant="outline" size="sm" disabled={busy} onClick={() => loadZone(domain)}>
			<RefreshCw className={cn(zone.busy === 'loading' && 'animate-spin')} />
			Reload
		</Button>
	);
	return (
		<>
			<header className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3.5 py-3.5 wide:px-6">
				<Title domain={domain} />
				<div className="flex items-center gap-2 text-muted-foreground">
					Mail
					<Choice
						label="Mail"
						value={mode}
						text={dns.mailLabel(mode)}
						options={dns.MAIL_MODES}
						onChange={(m) => setMode(domain, m)}
						disabled={busy}
						className="text-foreground"
					/>
				</div>
				<div className="flex w-full flex-wrap gap-2 *:grow wide:ml-auto wide:w-auto wide:*:grow-0">
					<Input
						type="search"
						className="h-8 basis-full wide:w-44 wide:basis-auto"
						placeholder="Filter records"
						aria-label="Filter records"
						value={filter}
						onChange={(e) => setFilter(e.target.value)}
					/>
					<Button variant="outline" size="sm" disabled={busy} onClick={onHistory}>
						<History />
						History
					</Button>
					{reload}
					<Button size="sm" disabled={busy} title="Press N" onClick={onAdd}>
						<Plus />
						Add record
					</Button>
				</div>
			</header>

			{note && (
				<Notice
					tone={note.kind}
					actions={
						<>
							{'reload' in note && note.reload && reload}
							<Button variant="ghost" size="xs" onClick={() => dismissNote(domain)}>
								Dismiss
							</Button>
						</>
					}
				>
					{note.text}
					{'lines' in note && note.lines && (
						<ul className="mt-1.5 font-mono text-[13px]">
							{note.lines.map((line) => (
								<li key={line}>{line}</li>
							))}
						</ul>
					)}
				</Notice>
			)}
			{need && (
				<Notice
					tone="warn"
					actions={
						<Button variant="outline" size="xs" onClick={() => setMode(domain, need)}>
							Switch to {dns.mailLabel(need)}
						</Button>
					}
				>
					Mail is set to {dns.mailLabel(mode)}, and Namecheap silently drops {need} records under that setting.
				</Notice>
			)}

			<div aria-hidden="true" className={cn('hidden border-b py-1.5 text-[13px] text-muted-foreground wide:grid', ROW_GRID)}>
				<span />
				{['Type', 'Host', 'Value', 'TTL'].map((title) => (
					<span key={title} className="px-2">
						{title}
					</span>
				))}
			</div>
			<ul aria-label="Records">
				{shown.map(({ row, check }) => (
					<RecordRow
						key={row.id}
						domain={domain}
						row={row}
						error={check.error}
						warning={check.warning}
						field={check.field}
						locked={busy}
						isNew={row.id === newRow}
					/>
				))}
			</ul>
			{!shown.length && <p className="p-8 text-muted-foreground">{rows.length ? 'No records match.' : 'No records yet.'}</p>}

			{(base.srv === null || base.srv.length > 0) && (
				<section className="px-3.5 pt-6 wide:px-6">
					<h2 className="font-medium">SRV records</h2>
					<p className="text-muted-foreground">
						{base.srv
							? 'Read-only here. Edit them on Namecheap’s site.'
							: 'Couldn’t be checked. If this domain has any, look at them on Namecheap’s site after saving.'}
					</p>
					<ul className="mt-1.5 space-y-1.5 font-mono text-[13px] wrap-anywhere">
						{base.srv?.map((line) => (
							<li key={line}>{line}</li>
						))}
					</ul>
				</section>
			)}
		</>
	);
}
