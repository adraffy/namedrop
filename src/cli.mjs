#!/usr/bin/env bun
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { ensureEnvFile, tilde } from './config.mjs';
import { startServer } from './server.mjs';

const HELP = `namedrop: a better editor for Namecheap DNS records

usage:
  namedrop              edit your domains in the browser
  namedrop --demo       try it on a fake account, with no API key

options:
  --port <n>            server port (default: 5380, or 5381 for --demo)
  --open / --no-open    open the browser (default: open, unless running over SSH)
  -v, --version         show the version
  -h, --help            show this help
`;

function fail(message) {
	console.error(message);
	process.exit(1);
}

function canOpenBrowser() {
	const { env, platform } = process;
	if (env.SSH_CONNECTION || env.SSH_CLIENT || env.SSH_TTY) return false;
	return platform === 'darwin' || platform === 'win32' || Boolean(env.BROWSER || env.DISPLAY || env.WAYLAND_DISPLAY);
}

function openBrowser(url) {
	const browser = process.env.BROWSER?.split(':')[0];
	const [cmd, ...args] = browser ? [browser] : ({ darwin: ['open'], win32: ['cmd', '/c', 'start', ''] }[process.platform] ?? ['xdg-open']);
	const child = spawn(cmd, [...args, url], { stdio: 'ignore', detached: true });
	child.on('error', () => console.log('couldn’t open a browser; open the URL yourself'));
	child.unref();
}

let values;
try {
	({ values } = parseArgs({
		allowNegative: true,
		options: {
			demo: { type: 'boolean' },
			port: { type: 'string' },
			open: { type: 'boolean' },
			version: { type: 'boolean', short: 'v' },
			help: { type: 'boolean', short: 'h' },
		},
	}));
} catch (err) {
	fail(`${err.message.split('. ')[0]}\nrun namedrop --help for the list of options`);
}

if (values.help) {
	process.stdout.write(HELP);
	process.exit();
}
if (values.version) {
	console.log(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
	process.exit();
}

const demo = Boolean(values.demo);
const port = values.port === undefined ? (demo ? 5381 : 5380) : Number(values.port);
if (!Number.isInteger(port) || port < 1 || port > 65535) fail('--port needs a number from 1 to 65535');

const settings = demo ? '' : await ensureEnvFile();
let url;
try {
	url = await startServer({ port, demo });
} catch (err) {
	// Not the next free port: History is stored per address, so moving would hide it.
	if (err.code === 'EADDRINUSE')
		fail(`port ${port} is in use. If that’s namedrop, open http://localhost:${port}. If not, pick another with --port.`);
	throw err;
}
console.log(`namedrop   ${url}`);
console.log(demo ? 'account    demo data, nothing is sent to Namecheap' : `settings   ${tilde(settings)}`);
console.log('Ctrl-C to stop');
if (values.open ?? canOpenBrowser()) openBrowser(url);
