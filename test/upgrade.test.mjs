import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { commitAt, detectInstall } from '../src/upgrade.mjs';

test('tells a global install from a checkout', () => {
	assert.deepEqual(detectInstall('/home/me/.bun/install/global/node_modules/@adraffy/namedrop/'), {
		kind: 'global',
		bunInstall: '/home/me/.bun',
	});
	assert.equal(detectInstall('C:\\Users\\me\\.bun\\install\\global\\node_modules\\@adraffy\\namedrop\\').bunInstall, 'C:/Users/me/.bun');
	assert.equal(detectInstall(join(import.meta.dirname, '..')).kind, 'checkout');
	assert.equal(detectInstall(tmpdir()).kind, 'unknown');
});

test('reads the commit bun installed', () => {
	const dir = mkdtempSync(join(tmpdir(), 'namedrop-'));
	assert.equal(commitAt(dir), '');
	writeFileSync(join(dir, '.bun-tag'), 'adraffy-namedrop-2f4859c');
	assert.equal(commitAt(dir), '2f4859c');
	rmSync(dir, { recursive: true });
});
