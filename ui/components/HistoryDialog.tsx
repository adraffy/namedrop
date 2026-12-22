import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { loadSnapshot, plural, readHistory } from '../lib/store.ts';

const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function HistoryDialog({ domain, onClose }: { domain: string; onClose: () => void }) {
	const snapshots = readHistory(domain);
	return (
		<Dialog open onOpenChange={onClose}>
			<DialogContent className="gap-0 p-0">
				<DialogHeader className="p-5 pr-12 text-left">
					<DialogTitle>History</DialogTitle>
					<DialogDescription>
						{snapshots.length
							? 'How the domain looked before each save made in this browser. Loading one doesn’t save it: you review the changes first.'
							: 'A copy of the domain is kept in this browser before each save. There are none yet.'}
					</DialogDescription>
				</DialogHeader>
				{snapshots.length > 0 && (
					<ul className="max-h-[50dvh] divide-y overflow-y-auto border-t">
						{snapshots.map((s) => (
							<li key={s.at} className="flex items-center gap-3 px-5 py-2">
								<span className="flex-1">
									{when.format(s.at)}
									<span className="ml-2 text-muted-foreground">{plural(s.records.length, 'record')}</span>
								</span>
								<Button
									variant="outline"
									size="xs"
									onClick={() => {
										onClose();
										loadSnapshot(domain, s);
									}}
								>
									Load
								</Button>
							</li>
						))}
					</ul>
				)}
			</DialogContent>
		</Dialog>
	);
}
