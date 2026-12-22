import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

const TONES = {
	plain: 'bg-muted',
	good: 'border-transparent bg-added-soft',
	warn: 'border-transparent bg-edited-soft',
	bad: 'border-transparent bg-removed-soft',
};

export function Notice({ tone, children, actions }: { tone: keyof typeof TONES; children: ReactNode; actions?: ReactNode }) {
	return (
		<div
			role={tone === 'bad' ? 'alert' : 'status'}
			className={cn('mx-3.5 mb-3 flex items-start gap-3 rounded-md border px-3 py-2 wide:mx-6', TONES[tone])}
		>
			<div className="min-w-0 flex-1 self-center wrap-anywhere">{children}</div>
			{actions}
		</div>
	);
}
