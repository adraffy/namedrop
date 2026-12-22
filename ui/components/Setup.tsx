import type { ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import type { ApiError } from '../lib/namecheap.ts';
import { start, useStore } from '../lib/store.ts';
import { CopyButton } from './CopyButton.tsx';

const API_PAGE = 'https://ap.www.namecheap.com/settings/tools/apiaccess/';

export function errorText({ code, message }: ApiError, ip: string) {
	if (code !== 1011150) return message;
	return `Namecheap doesn’t accept requests from this IP address${ip ? ` (${ip})` : ''}. Whitelist it under Profile > Tools > API Access. Namecheap said: ${message}`;
}

function Step({ n, title, children }: { n: number; title: string; children: ReactNode }) {
	return (
		<li className="grid grid-cols-[24px_minmax(0,1fr)] gap-x-2 pb-6">
			<span aria-hidden="true" className="font-semibold tabular-nums">
				{n}
			</span>
			<div className="space-y-1.5">
				<h2 className="font-semibold">{title}</h2>
				{children}
			</div>
		</li>
	);
}

function Copyable({ text }: { text: string }) {
	return (
		<div className="flex items-center gap-2.5">
			<code className="font-mono text-[13px]">{text}</code>
			<CopyButton text={text} />
		</div>
	);
}

export function Setup() {
	const { config, setupError } = useStore();
	return (
		<main className="max-w-2xl px-5 py-10 sm:px-8">
			<h1 className="text-2xl font-semibold">Connect your Namecheap account</h1>
			<p className="mt-1.5 text-muted-foreground">Your key stays on this computer and is only ever sent to Namecheap.</p>
			{setupError && (
				<p role="alert" className="mt-4 rounded-md bg-removed-soft px-3 py-2">
					{errorText(setupError, config.ip)}
				</p>
			)}
			<ol className="mt-6">
				<Step n={1} title="Turn on API access">
					<p>
						In Namecheap, open{' '}
						<a className="underline underline-offset-2" href={API_PAGE} target="_blank" rel="noreferrer">
							Profile &gt; Tools &gt; API Access
						</a>
						. Namecheap asks for 20 domains, a $50 balance, or $50 spent in the last two years.
					</p>
				</Step>
				<Step n={2} title="Whitelist this computer’s IP address">
					{config.ip ? <Copyable text={config.ip} /> : <p>It couldn’t be detected. Look up your public IPv4 address and whitelist that.</p>}
				</Step>
				<Step n={3} title="Add your username and key">
					<p>Run this in a terminal:</p>
					<Copyable text="namedrop login" />
				</Step>
			</ol>
			<Button onClick={start}>Connect</Button>
		</main>
	);
}
