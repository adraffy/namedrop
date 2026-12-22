import { useEffect, useState } from 'react';
import { ChangeBar } from './components/ChangeBar.tsx';
import { HistoryDialog } from './components/HistoryDialog.tsx';
import { ReviewDialog } from './components/ReviewDialog.tsx';
import { Setup } from './components/Setup.tsx';
import { Sidebar } from './components/Sidebar.tsx';
import { ZoneView } from './components/ZoneView.tsx';
import { checkRow } from './lib/dns.ts';
import { takeToken } from './lib/namecheap.ts';
import { addRecord, getState, hasUnsaved, openFromHash, useStore, zoneChanges } from './lib/store.ts';

const MESSAGES = {
	loading: 'Loading your domains…',
	'no-token': 'Open the link namedrop printed in its terminal. It ends in #t= and a code, and changes each time namedrop starts.',
	'no-server': 'The local server isn’t answering. Start namedrop again, then reload this page.',
};

/** Whether the current zone has changes that could be saved now. */
function canReview() {
	const zone = getState().zones[getState().current];
	return Boolean(
		zone?.base && !zone.busy && zoneChanges(zone).length && !zone.rows.some((row) => checkRow(row, zone.rows, zone.mode).error),
	);
}

export function App() {
	const { screen, current, zones } = useStore();
	const [dialog, setDialog] = useState<'' | 'review' | 'history'>('');
	const [newRow, setNewRow] = useState(0);
	const zone = zones[current];
	const add = () => setNewRow(addRecord(getState().current));

	useEffect(() => {
		document.title = current ? `${current} · namedrop` : 'namedrop';
	}, [current]);

	useEffect(() => {
		const onHash = () => {
			if (takeToken()) location.reload();
			else if (getState().screen === 'ready') openFromHash();
		};
		const onUnload = (e: BeforeUnloadEvent) => {
			if (hasUnsaved()) e.preventDefault();
		};
		const onKey = (e: KeyboardEvent) => {
			const saving = (e.metaKey || e.ctrlKey) && e.key === 's';
			if (saving) e.preventDefault();
			if (document.querySelector('[role=dialog], [role=listbox]')) return;
			if (saving) {
				(document.activeElement as HTMLElement | null)?.blur(); // commit the field being edited
				if (canReview()) setDialog('review');
				return;
			}
			if (e.metaKey || e.ctrlKey || e.altKey || (e.target as Element).closest('input, textarea, [role=combobox]')) return;
			if (e.key === '/') {
				e.preventDefault();
				document.getElementById('domain-filter')?.focus();
			}
			if (e.key === 'n') {
				e.preventDefault();
				setNewRow(addRecord(getState().current));
			}
		};
		addEventListener('hashchange', onHash);
		addEventListener('beforeunload', onUnload);
		addEventListener('keydown', onKey);
		return () => {
			removeEventListener('hashchange', onHash);
			removeEventListener('beforeunload', onUnload);
			removeEventListener('keydown', onKey);
		};
	}, []);

	if (screen === 'setup') return <Setup />;
	if (screen !== 'ready') return <p className="p-8 text-muted-foreground">{MESSAGES[screen]}</p>;
	return (
		<div className="grid min-h-dvh grid-cols-[minmax(0,1fr)] grid-rows-[auto_1fr_auto] wide:grid-cols-[230px_minmax(0,1fr)] wide:grid-rows-[1fr_auto]">
			<Sidebar />
			<main className="min-w-0 pb-10">
				<ZoneView key={current} zone={zone} newRow={newRow} onAdd={add} onHistory={() => setDialog('history')} />
			</main>
			{zone?.base && <ChangeBar domain={current} zone={zone} onReview={() => setDialog('review')} />}
			{zone?.base && dialog === 'review' && <ReviewDialog domain={current} zone={zone} onClose={() => setDialog('')} />}
			{zone?.base && dialog === 'history' && <HistoryDialog domain={current} onClose={() => setDialog('')} />}
		</div>
	);
}
