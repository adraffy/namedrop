#!/usr/bin/env bun
import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { loadConfig } from './config.mjs';
import { login, logout } from './login.mjs';
import { startServer } from './server.mjs';
import { upgrade, version } from './upgrade.mjs';

const HELP = `namedrop: a better editor for Namecheap DNS records

usage:
  namedrop              edit your domains in the browser
  namedrop --demo       try it on a fake account, with no API key
  namedrop login        save your Namecheap username and API key (the first launch asks too)
  namedrop logout       forget them
  namedrop upgrade      update to the latest version
  namedrop version      show the version and commit (also: --version)

options:
  --lan                 also listen on your network, and print this machine's LAN link
  --port <n>            server port (default: 5380, or 5381 for --demo)
  --open / --no-open    open the browser (default: open, unless running over SSH)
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

let values, positionals;
try {
	({ values, positionals } = parseArgs({
		allowNegative: true,
		allowPositionals: true,
		options: {
			demo: { type: 'boolean' },
			lan: { type: 'boolean' },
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

const [command, ...extra] = positionals;
if (extra.length || (command && !['login', 'logout', 'upgrade', 'version'].includes(command))) {
	fail(`unknown command: ${positionals.join(' ')}\nrun namedrop --help for usage`);
}
if (values.version || command === 'version') {
	console.log(version());
	process.exit();
}
if (command === 'upgrade') process.exit((await upgrade()) ? 0 : 1);

const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
if (command === 'logout') {
	await logout();
	process.exit();
}
if (command === 'login') {
	if (!interactive) fail('namedrop login needs a terminal. Elsewhere, set NAMECHEAP_API_USER and NAMECHEAP_API_KEY.');
	process.exit((await login()) ? 0 : 1);
}

const demo = Boolean(values.demo);
const port = values.port === undefined ? (demo ? 5381 : 5380) : Number(values.port);
if (!Number.isInteger(port) || port < 1 || port > 65535) fail('--port needs a number from 1 to 65535');

if (!demo && interactive) {
	const { apiUser, apiKey } = await loadConfig();
	if (!(apiUser && apiKey) && !(await login())) process.exit(1);
}

let links;
try {
	links = await startServer({ port, demo, lan: values.lan });
} catch (err) {
	// Not the next free port: it's usually namedrop, already running, and the page keeps its theme per address.
	if (err.code === 'EADDRINUSE')
		fail(`port ${port} is in use. If that’s namedrop, use the link it printed. If not, pick another with --port.`);
	throw err;
}
console.log(`namedrop   ${links.url}`);
for (const link of links.lan) console.log(`network    ${link}`);
if (demo) console.log('account    demo data, nothing is sent to Namecheap');
if (values.lan) console.log('\nAnyone on your network who has the link can edit your DNS, and it travels over plain http.');
console.log('Ctrl-C to stop');
if (values.open ?? canOpenBrowser()) openBrowser(links.url);
