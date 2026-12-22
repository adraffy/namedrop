import { Trash2, Undo2 } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import * as dns from '../lib/dns.ts';
import { deleteRecord, editRecord, undoRecord } from '../lib/store.ts';
import { Choice } from './Choice.tsx';

/** One line on a wide screen, shared with the column titles. */
export const ROW_GRID = 'wide:grid-cols-[16px_132px_minmax(140px,1fr)_minmax(150px,3fr)_116px_66px] wide:gap-x-1.5 wide:pr-6 wide:pl-4';

const TYPE_OPTIONS = dns.TYPES.map(([type, label]): dns.Option => [type, label]);
const TTL_OPTIONS = dns.TTLS.map(([ttl, label]): dns.Option => [String(ttl), label]);

const TYPE_INK: Record<string, string> = {
	A: 'text-type-address',
	AAAA: 'text-type-address',
	CNAME: 'text-type-name',
	ALIAS: 'text-type-name',
	MX: 'text-type-mail',
	MXE: 'text-type-mail',
	TXT: 'text-type-text',
	URL: 'text-type-web',
	URL301: 'text-type-web',
	FRAME: 'text-type-web',
	CAA: 'text-type-policy',
	NS: 'text-type-policy',
};
const typeInk = (type: string) => TYPE_INK[type];

const LOOK = {
	same: { mark: '', row: 'hover:bg-muted/60', ink: '' },
	new: { mark: '+', row: 'bg-added-soft', ink: 'text-added' },
	edited: { mark: '~', row: 'bg-edited-soft', ink: 'text-edited' },
	deleted: { mark: '−', row: 'bg-removed-soft', ink: 'text-removed' },
};

// Plain text until you point at it or it has a problem.
const FIELD =
	'border-transparent bg-transparent shadow-none hover:not-disabled:border-input focus-visible:bg-background aria-invalid:border-destructive dark:bg-transparent dark:hover:bg-transparent';
const TEXT_FIELD = `${FIELD} px-1.5 py-1 font-mono leading-5 wide:text-[13px]`;
// Cut mid-line, so a long value looks cut. Editing shows all of it.
const VALUE_BOX = 'block max-h-[80px] min-h-8 overflow-hidden pt-[5px] pb-1 wrap-anywhere';
const SELECT_FIELD = `${FIELD} w-full px-2`;

const autosizes = CSS.supports('field-sizing', 'content');

/** Props are primitives where they can be, so editing one record doesn't redraw the others. */
export const RecordRow = memo(function RecordRow({
	domain,
	row,
	error,
	warning,
	field,
	locked,
	isNew,
}: {
	domain: string;
	row: dns.Row;
	error?: string;
	warning?: string;
	field?: dns.Check['field'];
	locked: boolean;
	isNew: boolean;
}) {
	const { id, rec } = row;
	const status = dns.rowStatus(row);
	const { mark, row: background, ink } = LOOK[status];
	const disabled = locked || status === 'deleted';
	const edit = (patch: Partial<dns.Rec>) => editRecord(domain, id, patch);

	// What's typed, while it's being typed. The record gets a cleaned-up copy, shown once you leave the field.
	const [host, setHost] = useState<string | null>(isNew ? '' : null);
	const [value, setValue] = useState<string | null>(null);
	const [pref, setPref] = useState<string | null>(null);

	const line = useRef<HTMLLIElement>(null);
	const type = useRef<HTMLButtonElement>(null);
	const undo = useRef<HTMLButtonElement>(null);
	const text = useRef<HTMLTextAreaElement>(null);
	useEffect(() => {
		if (!isNew) return;
		line.current?.scrollIntoView({ block: 'center' });
		type.current?.focus();
	}, [isNew]);

	const shownValue = value ?? rec.value;
	const parts = dns.valueParts(rec);
	const tinted = parts.some(([, isName]) => isName);
	useLayoutEffect(() => {
		if (autosizes || !text.current) return;
		text.current.style.height = 'auto';
		text.current.style.height = `${text.current.scrollHeight + 2}px`;
	}, [shownValue]);

	// Don't scold someone for a record they haven't filled in yet.
	const untouched = status === 'new' && !rec.value && field === 'value';
	const message = untouched ? '' : (error ?? warning);
	const invalid = (name: typeof field) => (field === name && !untouched) || undefined;

	return (
		<li ref={line} data-status={status} className={cn('border-b py-1.5 wide:py-[3px]', background)}>
			<div
				className={cn(
					'grid grid-cols-[20px_minmax(0,1fr)_124px_auto] items-start gap-x-1 gap-y-0.5 pr-3 pl-1.5',
					status === 'deleted' && '[&_:is(input,textarea,[role=combobox],[data-tint])]:line-through',
					ROW_GRID,
				)}
			>
				<span aria-hidden="true" className={cn('text-center font-mono leading-8 font-bold', ink)}>
					{mark}
				</span>
				<Choice
					ref={type}
					label="Type"
					value={rec.type}
					text={dns.typeLabel(rec.type)}
					options={TYPE_OPTIONS}
					ink={typeInk}
					onChange={(t) => edit({ type: t, ...(t === 'MX' && !rec.pref && { pref: 10 }) })}
					disabled={disabled}
					className={SELECT_FIELD}
				/>
				{/* The suffix wraps out of sight when it doesn't fit: cut short, it could read as a trailing dot. The margin is for the focus ring. */}
				<div className="col-span-3 col-start-2 row-start-2 flex h-8 min-w-0 flex-wrap overflow-clip [overflow-clip-margin:4px] wide:col-span-1 wide:col-start-auto wide:row-start-auto">
					<Input
						className={cn(TEXT_FIELD, 'field-sizing-content h-8 w-auto max-w-full min-w-9 flex-[0_1_auto]')}
						aria-label="Host"
						placeholder="@"
						spellCheck={false}
						autoCapitalize="off"
						autoComplete="off"
						aria-invalid={invalid('host')}
						disabled={disabled}
						value={host ?? rec.host}
						onChange={(e) => {
							setHost(e.target.value);
							edit({ host: e.target.value.trim() || '@' });
						}}
						onBlur={() => {
							if (host === null) return;
							edit({ host: dns.cleanHost(host, domain) });
							setHost(null);
						}}
					/>
					{rec.host !== '@' && (
						<span className="-ml-1.5 shrink-0 pt-px font-mono text-[11px] leading-[31px] whitespace-nowrap text-muted-foreground">
							.{domain}
						</span>
					)}
				</div>
				<div className="col-span-3 col-start-2 row-start-3 flex min-w-0 items-start gap-1 wide:col-span-1 wide:col-start-auto wide:row-start-auto">
					{rec.type === 'MX' && (
						<Input
							className={cn(TEXT_FIELD, 'h-8 w-11 shrink-0')}
							aria-label="Priority"
							title="Priority"
							inputMode="numeric"
							aria-invalid={invalid('pref')}
							disabled={disabled}
							value={pref ?? (Number.isNaN(rec.pref) ? '' : rec.pref)}
							onChange={(e) => {
								setPref(e.target.value);
								edit({ pref: e.target.value.trim() === '' ? Number.NaN : Number(e.target.value) });
							}}
							onBlur={() => setPref(null)}
						/>
					)}
					<div className="grid min-w-0 flex-1 *:[grid-area:1/1]">
						<Textarea
							ref={text}
							rows={1}
							className={cn(TEXT_FIELD, VALUE_BOX, 'peer resize-none focus:max-h-none', tinted && 'not-focus:text-transparent')}
							aria-label="Value"
							placeholder={dns.typeHint(rec.type)}
							spellCheck={false}
							autoCapitalize="off"
							aria-invalid={invalid('value')}
							disabled={disabled}
							value={shownValue}
							onChange={(e) => {
								setValue(e.target.value);
								edit({ value: dns.cleanValue(e.target.value) });
							}}
							onKeyDown={(e) => {
								if (e.key !== 'Enter') return;
								e.preventDefault();
								e.currentTarget.blur();
							}}
							onBlur={() => setValue(null)}
						/>
						{/* A text box can't colour its text, so this covers it until you edit. It has to wrap exactly the same way. */}
						{tinted && (
							<div
								aria-hidden="true"
								data-tint
								className={cn(
									VALUE_BOX,
									'pointer-events-none border border-transparent px-1.5 font-mono text-base leading-5 whitespace-pre-wrap peer-focus:hidden md:text-sm wide:text-[13px]',
									disabled && 'opacity-50',
								)}
							>
								{parts.map(([part, isName], i) => (
									<span key={i} className={isName ? typeInk(rec.type) : undefined}>
										{part}
									</span>
								))}
							</div>
						)}
					</div>
					{rec.ddns && (
						<Badge variant="outline" className="mt-1.5 text-muted-foreground" title="Dynamic DNS is on for this record">
							DDNS
						</Badge>
					)}
				</div>
				<Choice
					label="TTL"
					value={String(rec.ttl)}
					text={dns.ttlLabel(rec.ttl)}
					options={TTL_OPTIONS}
					onChange={(ttl) => edit({ ttl: Number(ttl) })}
					disabled={disabled}
					className={cn(SELECT_FIELD, 'col-start-3 row-start-1 wide:col-start-auto wide:row-start-auto')}
				/>
				<div className="col-start-4 row-start-1 flex justify-end text-muted-foreground wide:col-start-auto wide:row-start-auto">
					{(status === 'edited' || status === 'deleted') && (
						<Button
							ref={undo}
							variant="ghost"
							size="icon-sm"
							aria-label="Undo changes to this record"
							title="Undo"
							disabled={locked}
							onClick={() => {
								flushSync(() => undoRecord(domain, id));
								type.current?.focus();
							}}
						>
							<Undo2 />
						</Button>
					)}
					{status !== 'deleted' && (
						<Button
							variant="ghost"
							size="icon-sm"
							className="hover:bg-removed-soft hover:text-removed dark:hover:bg-removed-soft"
							aria-label="Delete record"
							title="Delete"
							disabled={locked}
							onClick={() => {
								flushSync(() => deleteRecord(domain, id));
								undo.current?.focus();
							}}
						>
							<Trash2 />
						</Button>
					)}
				</div>
			</div>
			{message && <p className={cn('px-8 pt-0.5 pb-1 text-[13px] wide:pl-[183px]', error ? 'text-removed' : 'text-edited')}>{message}</p>}
		</li>
	);
});
