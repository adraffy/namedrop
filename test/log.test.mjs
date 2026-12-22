import assert from 'node:assert/strict';
import test from 'node:test';
import { outcome } from '../src/log.mjs';

test('reads the outcome of a call from the reply, not only its HTTP status', () => {
	const body = (status, inner = '') => `<?xml version="1.0"?><ApiResponse Status="${status}" xmlns="x">${inner}</ApiResponse>`;
	assert.deepEqual(outcome({ status: 200, body: body('OK') }), ['ok', 'good']);
	assert.deepEqual(outcome({ status: 200, body: body('ERROR', '<Errors><Error Number="1011150">no</Error></Errors>') }), [
		'error 1011150',
		'bad',
	]);
	assert.deepEqual(outcome({ status: 200, body: body('OK', '<DomainDNSSetHostsResult Domain="a.com" IsSuccess="false" />') }), [
		'refused',
		'bad',
	]);
	assert.deepEqual(outcome({ status: 200, body: '<html>' }), ['error', 'bad']);
	assert.deepEqual(outcome({ status: 405, body: '' }), ['rate limited', 'warn']);
	assert.deepEqual(outcome({ status: 502, body: '' }), ['HTTP 502', 'bad']);
});
