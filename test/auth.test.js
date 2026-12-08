const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EventEmitter } = require('node:events');
const { authenticateSocket, ownPushRegistration, requireInternal } = require('../src/middleware/auth');

test('uses the authenticated user ID for sockets and rejects attempts to manage another user’s push token', async ({ mock }) => {
  mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.endsWith('/auth/session'));
    if (options.headers.Authorization !== 'Bearer verified') return new Response(null, { status: 401 });
    return Response.json({ state: 'ACTIVE', userId: '12', expiresAt: Math.floor(Date.now() / 1000) + 60 });
  });

  const socket = Object.assign(new EventEmitter(), {
    data: {},
    handshake: { auth: { accessToken: 'verified', userId: '93' } },
  });
  await authenticateSocket(socket, error => assert.equal(error, undefined));
  try {
    assert.equal(socket.data.userId, '12');
  } finally {
    socket.emit('disconnect');
  }
  const invalid = { data: {}, handshake: { auth: { accessToken: 'unverified' } } };
  await authenticateSocket(invalid, error => assert.match(error.message, /Authentication required/));

  const req = { body: { userId: 93 }, get: () => 'Bearer verified' };
  await ownPushRegistration(req, { sendStatus: status => assert.equal(status, 403) },
    () => assert.fail('Another user must not be allowed'));
  req.body.userId = 12;
  await ownPushRegistration(req, { sendStatus: () => assert.fail('Owner was rejected') }, () => {});
});

test('internal endpoints require a configured matching service credential', () => {
  const previous = process.env.FZ_INTERNAL_API_KEY;
  try {
    delete process.env.FZ_INTERNAL_API_KEY;
    requireInternal({ get: () => '' }, { sendStatus: code => assert.equal(code, 403) }, () => assert.fail());
    process.env.FZ_INTERNAL_API_KEY = 'internal-test';
    requireInternal({ get: () => 'incorrect-key' }, { sendStatus: code => assert.equal(code, 403) }, () => assert.fail());
    let allowed = false;
    requireInternal({ get: () => 'internal-test' }, { sendStatus: () => assert.fail() }, () => { allowed = true; });
    assert.ok(allowed);
  } finally {
    if (previous === undefined) delete process.env.FZ_INTERNAL_API_KEY;
    else process.env.FZ_INTERNAL_API_KEY = previous;
  }
});
