import { type Ref, useState } from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import type { Option } from '../lib/dns.ts';

/** A select. Its items are only rendered while it's open: a zone can have hundreds of these. */
export function Choice({
	label,
	value,
	text,
	options,
	onChange,
	...trigger
}: {
	label: string;
	value: string;
	/** What to show for the value, which may not be one of the options. */
	text: string;
	options: Option[];
	onChange: (value: string) => void;
	disabled?: boolean;
	className?: string;
	ref?: Ref<HTMLButtonElement>;
}) {
	const [open, setOpen] = useState(false);
	const all = options.some(([v]) => v === value) || !value ? options : [...options, [value, text] satisfies Option];
	return (
		<Select open={open} onOpenChange={setOpen} value={value} onValueChange={onChange}>
			<SelectTrigger size="sm" aria-label={label} {...trigger}>
				<SelectValue>{text}</SelectValue>
			</SelectTrigger>
			{open && (
				<SelectContent position="popper" align="start">
					{all.map(([v, name]) => (
						<SelectItem key={v} value={v}>
							{name}
						</SelectItem>
					))}
				</SelectContent>
			)}
		</Select>
	);
}
