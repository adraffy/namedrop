// `namedrop upgrade`: reinstall the latest commit, into the place it's installed now.

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PKG = '@adraffy/namedrop';
const REPO = 'adraffy/namedrop';
const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** How the copy at `root` was installed: { kind: 'global', bunInstall } | { kind: 'checkout' } | { kind: 'unknown' }. */
export function detectInstall(root = ROOT) {
	const global = /^(.*)\/install\/global\/node_modules\/@adraffy\/namedrop\/?$/.exec(root.replaceAll('\\', '/'));
	if (global) return { kind: 'global', bunInstall: global[1] };
	return { kind: existsSync(join(root, '.git')) ? 'checkout' : 'unknown' };
}

/** The commit at `root`, abbreviated; '' if it can't be told. Bun leaves it in .bun-tag for GitHub installs. */
export function commitAt(root = ROOT) {
	try {
		return /-([0-9a-f]{7,40})\s*$/.exec(readFileSync(join(root, '.bun-tag'), 'utf8'))?.[1] ?? '';
	} catch {
		if (detectInstall(root).kind !== 'checkout') return '';
		return spawnSync('git', ['-C', root, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).stdout?.trim() ?? '';
	}
}

export function version() {
	const { version } = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
	const commit = commitAt();
	return commit ? `${version} (${commit})` : version;
}

async function latestCommit() {
	// git first, if it's here: it has no API rate limit
	const git = spawnSync('git', ['ls-remote', `https://github.com/${REPO}.git`, 'HEAD'], { encoding: 'utf8', timeout: 15_000 });
	const found = /^([0-9a-f]{40})\s+HEAD/m.exec(git.stdout ?? '')?.[1];
	if (found) return found;
	const res = await fetch(`https://api.github.com/repos/${REPO}/commits/HEAD`, {
		headers: { accept: 'application/vnd.github.sha' },
		signal: AbortSignal.timeout(15_000),
	});
	const sha = (await res.text()).trim();
	if (!res.ok || !/^[0-9a-f]{40}$/.test(sha)) throw new Error(`HTTP ${res.status}`);
	return sha;
}

/** Resolves to whether this is now the latest version. */
export async function upgrade() {
	const install = detectInstall();
	if (install.kind === 'checkout') {
		console.log(`this is a git checkout at ${ROOT}\nupdate it with: git pull`);
		return false;
	}
	if (install.kind === 'unknown') {
		console.log(`can’t tell how namedrop was installed at ${ROOT}\nreinstall it with: bun add -g github:${REPO}`);
		return false;
	}

	let latest;
	try {
		latest = await latestCommit();
	} catch (err) {
		console.log(`couldn’t look up the latest version on GitHub: ${err.message}`);
		return false;
	}
	const before = commitAt();
	const isLatest = (commit) => Boolean(commit) && latest.startsWith(commit);
	if (isLatest(before)) {
		console.log(`already up to date (${before})`);
		return true;
	}

	const bun = (...args) => {
		console.log(`running: bun ${args.join(' ')}`);
		return spawnSync(process.execPath, args, { stdio: 'inherit', env: { ...process.env, BUN_INSTALL: install.bunInstall } }).status === 0;
	};
	// Naming the commit matters: given just the repo, bun keeps the one in its lockfile.
	const target = `${PKG}@github:${REPO}#${latest.slice(0, 7)}`;
	let ok = bun('add', '-g', target);
	if (ok && !isLatest(commitAt())) {
		// Only after an install that worked, so losing the network can't leave you with nothing.
		bun('remove', '-g', PKG);
		ok = bun('add', '-g', target);
	}
	const after = commitAt();
	if (!ok || !isLatest(after)) {
		console.log(`upgrade failed. Try: bun remove -g ${PKG} && bun add -g github:${REPO}`);
		return false;
	}
	console.log(`upgraded ${before || 'an unknown version'} → ${after}\nrestart namedrop if it’s running`);
	return true;
}
