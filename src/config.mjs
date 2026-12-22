// Who to sign in as. The username and options live in a settings file outside
// the package, which every update replaces. The API key lives in the system
// keychain, or in that file where there's no keychain.

import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseEnv } from 'node:util';

/** $NAMEDROP_CONFIG_DIR, else $XDG_CONFIG_HOME/namedrop, else ~/.config/namedrop. */
export function envFile(env = process.env) {
	return join(env.NAMEDROP_CONFIG_DIR || join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'namedrop'), '.env');
}

export const tilde = (path) => (path.startsWith(homedir()) ? `~${path.slice(homedir().length)}` : path);

async function readEnvFile() {
	try {
		return await readFile(envFile(), 'utf8');
	} catch (err) {
		if (err.code === 'ENOENT') return '';
		throw err;
	}
}

// parseEnv has no escapes, so use a quote the value doesn't contain.
function quote(value) {
	if (/^[\w.@-]*$/.test(value)) return value;
	const mark = [`'`, '"', '`'].find((q) => !value.includes(q));
	if (!mark || /[\r\n]/.test(value)) throw new Error('that value can’t be stored in the settings file');
	return mark + value + mark;
}

/** Set variables in the settings file, or remove the ones given as null. Other lines stay. */
export async function saveEnv(changes) {
	const file = envFile();
	const before = await readEnvFile();
	const lines = before.split(/\r?\n/).filter((line) => !Object.hasOwn(changes, /^\s*(?:export\s+)?(\w+)\s*=/.exec(line)?.[1] ?? ''));
	while (lines.at(-1) === '') lines.pop();
	for (const [name, value] of Object.entries(changes)) {
		if (value !== null) lines.push(`${name}=${quote(value)}`);
	}
	const after = lines.length ? `${lines.join('\n')}\n` : '';
	if (after === before) return;
	await mkdir(dirname(file), { recursive: true, mode: 0o700 });
	await writeFile(file, after, { mode: 0o600 });
	await chmod(file, 0o600); // in case it already existed with wider permissions
}

// A separate settings folder gets separate keychain entries, so trying things
// out in one can't touch the real key.
const entry = ({ apiUser, sandbox }) => ({
	service: process.env.NAMEDROP_CONFIG_DIR ? `namedrop ${process.env.NAMEDROP_CONFIG_DIR}` : 'namedrop',
	name: sandbox ? `sandbox:${apiUser}` : apiUser,
});

export const keychainName = { darwin: 'macOS Keychain', win32: 'Windows Credential Manager' }[process.platform] ?? 'system keyring';

// Asking the keychain can prompt the user, so ask once per run.
const known = new Map();
export const forgetKeys = () => known.clear();

async function keychainGet(who, secrets) {
	const { service, name } = entry(who);
	if (!secrets || !name) return '';
	if (!known.has(name)) {
		let key;
		try {
			key = await secrets.get({ service, name });
		} catch {} // no keychain here, or access refused
		if (!key) return '';
		known.set(name, key);
	}
	return known.get(name);
}

/** Read on every request, so changes don't need a restart. The shell wins, then the file, then the keychain. */
export async function loadConfig(secrets = Bun.secrets) {
	const file = parseEnv(await readEnvFile());
	const get = (name) => (process.env[name] ?? file[name] ?? '').trim();
	const who = { apiUser: get('NAMECHEAP_API_USER'), sandbox: /^(1|true|yes)$/i.test(get('NAMECHEAP_SANDBOX')) };
	return {
		...who,
		apiKey: get('NAMECHEAP_API_KEY') || (await keychainGet(who, secrets)),
		userName: get('NAMECHEAP_USERNAME') || who.apiUser,
		clientIp: get('NAMECHEAP_CLIENT_IP'),
	};
}

/** Save who to sign in as. Resolves to where the key went. */
export async function saveLogin({ apiUser, apiKey, sandbox }, secrets = Bun.secrets) {
	forgetKeys();
	try {
		await secrets.set({ ...entry({ apiUser, sandbox }), value: apiKey });
	} catch {
		await saveEnv({ NAMECHEAP_API_USER: apiUser, NAMECHEAP_API_KEY: apiKey });
		return tilde(envFile());
	}
	// A key left in the file would win over the one just saved.
	await saveEnv({ NAMECHEAP_API_USER: apiUser, NAMECHEAP_API_KEY: null });
	return keychainName;
}

/** Forget the saved login. Resolves to its username, or '' if there was none. */
export async function removeLogin(secrets = Bun.secrets) {
	const { apiUser, sandbox } = await loadConfig(secrets);
	forgetKeys();
	if (apiUser) await secrets?.delete(entry({ apiUser, sandbox })).catch(() => {});
	await saveEnv({ NAMECHEAP_API_USER: null, NAMECHEAP_API_KEY: null });
	return apiUser;
}
