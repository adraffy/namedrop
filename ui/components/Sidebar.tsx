import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import type { Option } from '../lib/dns.ts';
import { plural, useStore, zoneChanges } from '../lib/store.ts';
import { Choice } from './Choice.tsx';
import { ThemeToggle } from './ThemeToggle.tsx';

const open = (domain: string) => {
	location.hash = domain;
};

export function Sidebar() {
	const { config, domains, current, zones } = useStore();
	const [filter, setFilter] = useState('');
	const q = filter.trim().toLowerCase();
	const shown = domains.filter((d) => d.name.includes(q));
	const [first] = shown;
	const note = config.demo ? 'Demo data' : config.sandbox ? 'Sandbox' : '';
	return (
		<nav
			aria-label="Domains"
			className="flex items-center gap-2 border-b bg-sidebar px-3.5 py-2 wide:sticky wide:top-0 wide:row-span-full wide:h-dvh wide:flex-col wide:items-stretch wide:gap-0 wide:border-r wide:border-b-0 wide:p-0"
		>
			<div className="hidden p-3 pb-2 wide:block">
				<Input
					id="domain-filter"
					type="search"
					className="h-8 bg-background"
					placeholder={`Find in ${plural(domains.length, 'domain')}`}
					aria-label="Find a domain"
					title="Press / to jump here"
					value={filter}
					onChange={(e) => setFilter(e.target.value)}
					onKeyDown={(e) => {
						if (e.key === 'Enter' && first) open(first.name);
					}}
				/>
			</div>
			<ul className="hidden min-h-0 flex-1 overflow-y-auto px-1.5 wide:block">
				{shown.map(({ name, external }) => {
					const unsaved = zoneChanges(zones[name]).length > 0;
					return (
						<li key={name}>
							<button
								type="button"
								title={name}
								aria-current={name === current ? 'page' : undefined}
								onClick={() => open(name)}
								className="relative flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 aria-[current]:bg-accent aria-[current]:font-medium aria-[current]:before:absolute aria-[current]:before:inset-y-1.5 aria-[current]:before:left-0 aria-[current]:before:w-[3px] aria-[current]:before:rounded-full aria-[current]:before:bg-primary"
							>
								<span className="flex-1 truncate">{name}</span>
								{(unsaved || external) && (
									<span className={cn('text-xs font-normal', unsaved ? 'text-edited' : 'text-muted-foreground')}>
										{unsaved ? 'unsaved' : 'other DNS'}
									</span>
								)}
							</button>
						</li>
					);
				})}
				{!shown.length && <li className="px-2 py-1.5 text-muted-foreground">No match</li>}
			</ul>
			<Choice
				label="Domain"
				value={current}
				text={current || 'Pick a domain'}
				options={domains.map((d): Option => [d.name, d.name])}
				onChange={open}
				className="min-w-0 flex-1 bg-background wide:hidden"
			/>
			<div className="flex items-center gap-2 text-muted-foreground wide:border-t wide:py-1.5 wide:pr-1.5 wide:pl-3.5">
				<span className="flex-1 truncate">{config.account}</span>
				{note && <Badge variant="outline">{note}</Badge>}
				<ThemeToggle />
			</div>
		</nav>
	);
}
