// One line in the terminal per call to Namecheap. Never the parameters or the key.

const colors = process.stdout.isTTY && !process.env.NO_COLOR;
const paint = (code) => (text) => (colors ? `\x1b[${code}m${text}\x1b[0m` : text);
const dim = paint(2);
const COLORS = { good: paint(32), warn: paint(33), bad: paint(31) };

/** What to say about Namecheap's reply, and how: [text, 'good' | 'warn' | 'bad']. */
export function outcome({ status, body }) {
	if (status === 405) return ['rate limited', 'warn'];
	if (status !== 200) return [`HTTP ${status}`, 'bad'];
	// Errors come with HTTP 200 too, and a refused save even comes with Status="OK".
	if (!/<ApiResponse\b[^>]*\bStatus="OK"/i.test(body)) {
		const [, number] = /<Error\b[^>]*\bNumber="(\d+)"/i.exec(body) ?? [];
		return [number ? `error ${number}` : 'error', 'bad'];
	}
	if (/<DomainDNSSetHostsResult\b[^>]*\bIsSuccess="false"/i.test(body)) return ['refused', 'bad'];
	return ['ok', 'good'];
}

export function logCall(command, started, [text, tone]) {
	const time = new Date().toTimeString().slice(0, 8);
	console.log(`${dim(time)}  ${command.padEnd(35)}  ${COLORS[tone](text)}  ${dim(`${Date.now() - started}ms`)}`);
}
