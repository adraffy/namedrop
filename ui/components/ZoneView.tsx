import { ArrowDown, ArrowUp, ExternalLink, Plus, RefreshCw, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import * as dns from '../lib/dns.ts';
import {
	describe,
	dismissNote,
	type LoadedZone,
	loadZone,
	type Note,
	setMode,
	setSort,
	undoSave,
	useStore,
	type Zone,
	zoneChanges,
} from '../lib/store.ts';
import { Choice } from './Choice.tsx';
import { Notice } from './Notice.tsx';
import { RecordRow, ROW_GRID } from './RecordRow.tsx';
import { errorText } from './Setup.tsx';

type Props = { zone?: Zone; newRow: number; onAdd: () => void };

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

/** The domain, and a link to its website. Plain http, because Namecheap's own redirects don't answer https. */
function Title({ domain }: { domain: string }) {
	const label = `Open ${domain} in a new tab`;
	return (
		<div className="flex w-full items-center gap-2.5 wide:w-auto">
			<img src="/icon.svg" alt="" className="size-7 shrink-0" />
			<h1 className="min-w-0 text-xl leading-8 font-semibold wrap-anywhere">{domain}</h1>
			<Button asChild variant="ghost" size="icon-sm" className="-ml-1.5 text-muted-foreground hover:text-primary">
				<a href={`http://${domain}`} target="_blank" rel="noreferrer" title={label} aria-label={label}>
					<ExternalLink />
				</a>
			</Button>
		</div>
	);
}

const COLUMNS: [dns.SortKey, string][] = [
	['type', 'Type'],
	['host', 'Host'],
	['value', 'Value'],
	['ttl', 'TTL'],
];

/** Click one to sort by it, and again to reverse. On a narrow screen there are no columns, so they're a row of sort buttons. */
function ColumnTitles() {
	const { sort } = useStore();
	const Arrow = sort.desc ? ArrowDown : ArrowUp;
	return (
		<div className={cn('flex items-center gap-x-1 border-b px-3.5 py-0.5 text-[13px] text-muted-foreground wide:grid', ROW_GRID)}>
			<span className="wide:invisible wide:w-0">Sort</span>
			{COLUMNS.map(([by, title]) => {
				const active = sort.by === by;
				return (
					<Button
						key={by}
						variant="ghost"
						size="xs"
						className={cn('h-7 justify-self-start px-2 text-[13px] font-normal has-[>svg]:px-2', active && 'text-foreground')}
						aria-label={active ? `${title}, sorted ${sort.desc ? 'descending' : 'ascending'}` : `Sort by ${title}`}
						title={active ? 'Reverse the order' : `Sort by ${title}`}
						onClick={() => setSort({ by, desc: active && !sort.desc })}
					>
						{title}
						{active && <Arrow />}
					</Button>
				);
			})}
		</div>
	);
}

function Records({ domain, zone, newRow, onAdd }: { domain: string; zone: LoadedZone } & Props) {
	const { config, sort } = useStore();
	const [filter, setFilter] = useState('');
	const { rows, mode, base } = zone;
	const busy = Boolean(zone.busy);
	const note: Note | undefined = zone.error ? { kind: 'bad', text: errorText(zone.error, config.ip) } : zone.note;
	// Undoing replaces unsaved edits, so it waits until there are none.
	const before = note?.before && !zoneChanges(zone).length && !dns.sameZone(base, note.before) ? note.before : undefined;

	const q = filter.trim().toLowerCase();
	const checked = dns.sortRows(rows, sort).map((row) => ({ row, check: dns.checkRow(row, rows, mode) }));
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
					{reload}
					<Button size="sm" disabled={busy} aria-label="Add record" title="Add a record (N)" onClick={onAdd}>
						<Plus />
						Add
					</Button>
				</div>
			</header>

			{note && (
				<Notice
					tone={note.kind}
					actions={
						<>
							{note.sent && reload}
							{before && (
								<Button variant="outline" size="xs" disabled={busy} onClick={() => undoSave(domain, before)}>
									<Undo2 />
									Undo save
								</Button>
							)}
							<Button variant="ghost" size="xs" onClick={() => dismissNote(domain)}>
								Dismiss
							</Button>
						</>
					}
				>
					{note.text}
					{note.lines && (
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

			<ColumnTitles />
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
