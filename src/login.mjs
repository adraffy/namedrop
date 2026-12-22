// Asking for the username and key in the terminal.

import { createInterface } from 'node:readline/promises';
import { loadConfig, removeLogin, saveLogin } from './config.mjs';
import { callNamecheap, publicIp } from './namecheap.mjs';

const API_PAGE = 'https://ap.www.namecheap.com/settings/tools/apiaccess/';

async function ask(question) {
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	const closed = new Promise((resolve) => rl.once('close', () => resolve(null)));
	const answer = await Promise.race([rl.question(question), closed]);
	rl.close();
	return answer?.trim() ?? null;
}

/** Like ask, but nothing typed or pasted is shown. Resolves to null on Ctrl-C or Ctrl-D. */
export function askHidden(question, { input = process.stdin, output = process.stdout } = {}) {
	return new Promise((resolve) => {
		let text = '';
		const finish = (value) => {
			input.off('data', onData);
			input.setRawMode(false);
			input.pause();
			output.write(value ? `(${value.length} characters)\n` : '\n');
			resolve(value);
		};
		const onData = (chunk) => {
			// some terminals wrap a paste in markers
			const typed = chunk.toString('utf8').replaceAll('\x1b[200~', '').replaceAll('\x1b[201~', '');
			if (typed.startsWith('\x1b')) return; // arrows and other special keys
			for (const ch of typed) {
				if (ch === '\r' || ch === '\n') return finish(text.trim());
				if (ch === '\x03' || ch === '\x04') return finish(null);
				if (ch === '\x7f' || ch === '\b') text = text.slice(0, -1);
				else if (ch >= ' ') text += ch;
			}
		};
		output.write(question);
		input.setRawMode(true);
		input.resume();
		input.on('data', onData);
	});
}

/** Try the login. Resolves to { ok, unlisted, message }: unlisted means only the IP address is in the way. */
export async function tryLogin(config, call = callNamecheap) {
	let res;
	try {
		res = await call(config, 'namecheap.domains.getList', { Page: '1', PageSize: '10' });
	} catch (err) {
		return { ok: false, message: `couldn’t reach Namecheap: ${err.message}` };
	}
	const error = /<Error Number="(\d+)">([^<]*)</.exec(res.body);
	if (error?.[1] === '1011150') return { ok: false, unlisted: true, message: error[2] };
	if (error) return { ok: false, message: `Namecheap said: ${error[2]}` };
	if (res.status !== 200 || !/<ApiResponse Status="OK"/.test(res.body))
		return { ok: false, message: `Namecheap answered with HTTP ${res.status}` };
	const count = Number(/<TotalItems>(\d+)</.exec(res.body)?.[1] ?? 0);
	return { ok: true, message: `connected, ${count} domain${count === 1 ? '' : 's'}` };
}

/** `namedrop login`, and the first launch. Resolves to whether there's now a saved login. */
export async function login() {
	const config = await loadConfig();
	const ip = await publicIp(config).catch(() => '');
	console.log(`Connect your Namecheap account

  1. Turn on API access: ${API_PAGE}
  2. Whitelist this computer’s IP address there${ip ? `: ${ip}` : ''}
  3. Enter your username and the API key it shows you
`);
	const apiUser = await ask(`username${config.apiUser ? ` (${config.apiUser})` : ''}: `);
	const who = apiUser || (apiUser === '' && config.apiUser);
	if (!who) return false;
	const apiKey = await askHidden('API key (hidden): ');
	if (!apiKey) return false;

	const next = { ...config, apiUser: who, apiKey, userName: config.userName === config.apiUser ? who : config.userName };
	console.log('checking…');
	const result = await tryLogin(next);
	if (!result.ok && !result.unlisted) {
		console.log(`${result.message}\nNothing was saved.`);
		return false;
	}
	const place = await saveLogin(next);
	console.log(result.ok ? result.message : `Namecheap doesn’t accept this IP address yet. Whitelist ${ip || 'it'} at the link above.`);
	console.log(`key saved in: ${place}\n`);
	for (const name of ['NAMECHEAP_API_USER', 'NAMECHEAP_API_KEY']) {
		if (process.env[name]) console.log(`note: ${name} is also set in your shell, and wins over what was just saved`);
	}
	return true;
}

/** `namedrop logout` */
export async function logout() {
	const user = await removeLogin();
	console.log(user ? `removed the saved login for ${user}` : 'no login is saved');
}
