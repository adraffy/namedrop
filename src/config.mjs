// Settings live outside the package, which every upgrade replaces.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseEnv } from 'node:util';

const TEMPLATE = `# namedrop settings. Get the key at Namecheap > Profile > Tools > API Access.
NAMECHEAP_API_USER=
NAMECHEAP_API_KEY=

# Optional
# NAMECHEAP_USERNAME=      account to act on, if it isn't the API user
# NAMECHEAP_CLIENT_IP=     whitelisted IPv4 address, if detection gets it wrong
# NAMECHEAP_SANDBOX=1      use api.sandbox.namecheap.com
`;

/** $NAMEDROP_CONFIG_DIR, else $XDG_CONFIG_HOME/namedrop, else ~/.config/namedrop. */
export function envFile(env = process.env) {
	return join(env.NAMEDROP_CONFIG_DIR || join(env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'namedrop'), '.env');
}

export const tilde = (path) => (path.startsWith(homedir()) ? `~${path.slice(homedir().length)}` : path);

/** Create the settings file, readable only by its owner, unless it's there already. */
export async function ensureEnvFile(file = envFile()) {
	await mkdir(dirname(file), { recursive: true, mode: 0o700 });
	try {
		await writeFile(file, TEMPLATE, { flag: 'wx', mode: 0o600 });
	} catch (err) {
		if (err.code !== 'EEXIST') throw err;
	}
	return file;
}

/** Read on every request, so editing the file doesn't need a restart. The shell wins over the file. */
export async function loadConfig() {
	let file = {};
	try {
		file = parseEnv(await readFile(envFile(), 'utf8'));
	} catch (err) {
		if (err.code !== 'ENOENT') throw err;
	}
	const get = (name) => (process.env[name] ?? file[name] ?? '').trim();
	const apiUser = get('NAMECHEAP_API_USER');
	return {
		apiUser,
		apiKey: get('NAMECHEAP_API_KEY'),
		userName: get('NAMECHEAP_USERNAME') || apiUser,
		clientIp: get('NAMECHEAP_CLIENT_IP'),
		sandbox: /^(1|true|yes)$/i.test(get('NAMECHEAP_SANDBOX')),
	};
}
