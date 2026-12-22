import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { afterEach, beforeEach } from 'node:test';
import { envFile, forgetKeys, loadConfig, removeLogin, saveLogin } from '../src/config.mjs';
import { askHidden, tryLogin } from '../src/login.mjs';

const user = { apiUser: 'someone', apiKey: 'k3y', sandbox: false };

// stands in for Bun.secrets, so tests never touch the real keychain
function fakeKeychain() {
	const items = new Map();
	const id = ({ service, name }) => `${service}/${name}`;
	return {
		items,
		get: async (o) => items.get(id(o)) ?? null,
		set: async (o) => void items.set(id(o), o.value),
		delete: async (o) => items.delete(id(o)),
	};
}
const noKeychain = Object.fromEntries(['get', 'set', 'delete'].map((k) => [k, async () => Promise.reject(new Error('no keyring'))]));

const saved = {};
beforeEach(() => {
	for (const name of Object.keys(process.env)) {
		if (!/^NAME(CHEAP|DROP)_/.test(name)) continue;
		saved[name] = process.env[name];
		delete process.env[name];
	}
	process.env.NAMEDROP_CONFIG_DIR = mkdtempSync(join(tmpdir(), 'namedrop-'));
	forgetKeys();
});
afterEach(() => {
	rmSync(process.env.NAMEDROP_CONFIG_DIR, { recursive: true });
	delete process.env.NAMEDROP_CONFIG_DIR;
	Object.assign(process.env, saved);
});

test('keeps the key in the keychain and out of the file', async () => {
	const keychain = fakeKeychain();
	writeFileSync(envFile(), '# mine\nNAMECHEAP_API_KEY=old\nNAMECHEAP_CLIENT_IP=192.0.2.1\n');
	await saveLogin(user, keychain);
	assert.equal(readFileSync(envFile(), 'utf8'), '# mine\nNAMECHEAP_CLIENT_IP=192.0.2.1\nNAMECHEAP_API_USER=someone\n');
	const config = await loadConfig(keychain);
	assert.equal(config.apiKey, 'k3y');
	assert.equal(config.userName, 'someone');

	assert.equal(await removeLogin(keychain), 'someone');
	assert.equal(keychain.items.size, 0);
	assert.equal((await loadConfig(keychain)).apiKey, '');
	assert.equal(readFileSync(envFile(), 'utf8'), '# mine\nNAMECHEAP_CLIENT_IP=192.0.2.1\n');
});

test('falls back to an owner-only file without a keychain', async () => {
	for (const keychain of [noKeychain, undefined]) {
		await saveLogin({ ...user, apiKey: 'a "b" #c' }, keychain ?? null);
		assert.equal(statSync(envFile()).mode & 0o777, 0o600);
		assert.equal((await loadConfig(keychain ?? null)).apiKey, 'a "b" #c');
	}
});

test('shell variables win, and sandbox has its own key', async () => {
	const keychain = fakeKeychain();
	await saveLogin(user, keychain);
	await saveLogin({ ...user, apiKey: 'sandbox-key', sandbox: true }, keychain);
	assert.equal((await loadConfig(keychain)).apiKey, 'k3y');
	process.env.NAMECHEAP_SANDBOX = '1';
	assert.equal((await loadConfig(keychain)).apiKey, 'sandbox-key');
	process.env.NAMECHEAP_API_KEY = 'shell';
	assert.equal((await loadConfig(keychain)).apiKey, 'shell');
});

test('hidden prompt never echoes, and handles paste, backspace and Ctrl-C', async () => {
	const run = async (...chunks) => {
		const input = Object.assign(new EventEmitter(), { setRawMode() {}, resume() {}, pause() {} });
		let shown = '';
		const answer = askHidden('key: ', { input, output: { write: (t) => (shown += t) } });
		for (const c of chunks) input.emit('data', Buffer.from(c));
		return { answer: await answer, shown };
	};
	assert.deepEqual(await run('\x1b[200~s3cret\x1b[201~', '\r'), { answer: 's3cret', shown: 'key: (6 characters)\n' });
	assert.equal((await run('ab', '\x7f', '\x1b[D', 'c\n')).answer, 'ac');
	assert.equal((await run('ab', '\x03')).answer, null);
});

test('tells a wrong key from an IP address that isn’t whitelisted', async () => {
	const reply = (body, status = 200) => tryLogin({}, async () => ({ status, body }));
	assert.deepEqual(await reply('<ApiResponse Status="OK" x=""><TotalItems>12</TotalItems></ApiResponse>'), {
		ok: true,
		message: 'connected, 12 domains',
	});
	assert.equal((await reply('<ApiResponse Status="ERROR"><Error Number="1011150">Invalid request IP</Error>')).unlisted, true);
	const wrong = await reply('<ApiResponse Status="ERROR"><Error Number="1011102">API Key is invalid</Error>');
	assert.deepEqual([wrong.ok, wrong.unlisted], [false, undefined]);
	assert.equal((await reply('busy', 405)).ok, false);
});
