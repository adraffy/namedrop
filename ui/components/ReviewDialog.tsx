import { type ReactNode, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import * as dns from '../lib/dns.ts';
import { type LoadedZone, plural, save, zoneChanges } from '../lib/store.ts';

const LOOK = {
	add: { mark: '+', ink: 'text-added', row: 'bg-added-soft' },
	edit: { mark: '~', ink: 'text-edited', row: 'bg-edited-soft' },
	mail: { mark: '~', ink: 'text-edited', row: 'bg-edited-soft' },
	remove: { mark: '−', ink: 'text-removed', row: 'bg-removed-soft' },
};

const target = (r: dns.Rec) => (r.type === 'MX' ? `${r.pref} ${r.value}` : r.value);
const text = (r: dns.Rec) => `${r.host}  ${target(r)}  ${dns.ttlLabel(r.ttl)}`;

function Was({ before, after }: { before: string; after: string }) {
	if (before === after) return after;
	return (
		<>
			<del className="text-removed">{before}</del> {after}
		</>
	);
}

/** What kind of record, and what about it. */
function parts(c: dns.Change): [ReactNode, ReactNode] {
	switch (c.kind) {
		case 'mail':
			return ['Mail', <Was key="mail" before={dns.mailLabel(c.before)} after={dns.mailLabel(c.after)} />];
		case 'add':
			return [dns.typeLabel(c.after.type), text(c.after)];
		case 'remove':
			return [dns.typeLabel(c.before.type), text(c.before)];
		case 'edit':
			return [
				<Was key="type" before={dns.typeLabel(c.before.type)} after={dns.typeLabel(c.after.type)} />,
				<span key="rest">
					<Was before={c.before.host} after={c.after.host} />
					{'  '}
					<Was before={target(c.before)} after={target(c.after)} />
					{'  '}
					<Was before={dns.ttlLabel(c.before.ttl)} after={dns.ttlLabel(c.after.ttl)} />
				</span>,
			];
	}
}

export function ReviewDialog({ domain, zone, onClose }: { domain: string; zone: LoadedZone; onClose: () => void }) {
	const changes = zoneChanges(zone);
	const kept = zone.rows.filter((r) => dns.rowStatus(r) === 'same').length;
	const go = useRef<HTMLButtonElement>(null);
	return (
		<Dialog open onOpenChange={onClose}>
			<DialogContent
				className="gap-0 p-0 sm:max-w-2xl"
				showCloseButton={false}
				onOpenAutoFocus={(e) => {
					e.preventDefault();
					go.current?.focus();
				}}
			>
				<DialogHeader className="p-5 pb-3 text-left">
					<DialogTitle className="wrap-anywhere">Save to {domain}?</DialogTitle>
					<DialogDescription>
						{dns.finalRecords(zone.rows).length
							? `${plural(kept, 'other record')} stay${kept === 1 ? 's' : ''} as is.`
							: 'This removes every record on the domain.'}
					</DialogDescription>
				</DialogHeader>
				<ul className="max-h-[50dvh] divide-y overflow-y-auto border-y font-mono text-[13px]">
					{changes.map((c, i) => {
						const [type, rest] = parts(c);
						return (
							<li
								key={i}
								className={cn(
									'grid grid-cols-[14px_76px_minmax(0,1fr)] gap-2 px-3.5 py-2 sm:grid-cols-[14px_100px_minmax(0,1fr)] sm:px-5',
									LOOK[c.kind].row,
								)}
							>
								<b className={LOOK[c.kind].ink}>{LOOK[c.kind].mark}</b>
								<span className="wrap-anywhere">{type}</span>
								<span className="wrap-anywhere whitespace-pre-wrap">{rest}</span>
							</li>
						);
					})}
				</ul>
				<DialogFooter className="p-4 sm:px-5">
					<Button variant="outline" onClick={onClose}>
						Keep editing
					</Button>
					<Button
						ref={go}
						onClick={() => {
							onClose();
							save(domain);
						}}
					>
						Save {plural(changes.length, 'change')}
					</Button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
