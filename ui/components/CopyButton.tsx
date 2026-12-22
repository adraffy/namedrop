import { Check, Copy } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';

export function CopyButton({ text }: { text: string }) {
	const [copied, setCopied] = useState(false);
	if (!navigator.clipboard) return null; // not available over plain http on a network
	const copy = async () => {
		await navigator.clipboard.writeText(text);
		setCopied(true);
		setTimeout(() => setCopied(false), 1500);
	};
	return (
		<Button variant="outline" size="xs" onClick={copy}>
			{copied ? <Check /> : <Copy />}
			{copied ? 'Copied' : 'Copy'}
		</Button>
	);
}
