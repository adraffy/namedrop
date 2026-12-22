import { Button } from '@/components/ui/button';
import { checkRow } from '../lib/dns.ts';
import { discard, type LoadedZone, plural, zoneChanges } from '../lib/store.ts';

export function ChangeBar({ domain, zone, onReview }: { domain: string; zone: LoadedZone; onReview: () => void }) {
	const changes = zoneChanges(zone);
	if (!changes.length) return null;
	const errors = zone.rows.filter((row) => checkRow(row, zone.rows, zone.mode).error).length;
	const count = (kind: string, word: string) => {
		const n = changes.filter((c) => c.kind === kind).length;
		return n ? [`${n} ${word}`] : [];
	};
	const parts = [...count('add', 'added'), ...count('edit', 'edited'), ...count('remove', 'removed')];
	if (changes.some((c) => c.kind === 'mail')) parts.push('mail setting changed');
	return (
		<section
			aria-label="Unsaved changes"
			className="sticky bottom-0 flex items-center gap-2 border-t border-primary/40 bg-bar px-3.5 py-2.5 wide:col-start-2 wide:px-6"
		>
			<p role="status" className="flex-1">
				{zone.busy === 'saving' ? 'Saving…' : parts.join(', ')}
				{errors > 0 && <span className="text-removed"> · {plural(errors, 'record')} to fix or finish</span>}
			</p>
			<Button
				variant="ghost"
				size="sm"
				className="text-removed hover:bg-removed hover:text-background dark:hover:bg-removed"
				disabled={Boolean(zone.busy)}
				onClick={() => discard(domain)}
			>
				Discard
			</Button>
			<Button size="sm" disabled={Boolean(zone.busy) || errors > 0} title="⌘S or Ctrl+S" onClick={onReview}>
				Review changes
			</Button>
		</section>
	);
}
