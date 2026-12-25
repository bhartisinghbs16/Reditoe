/**
 * Two-step sign-in for the admin console, from the first set-up onwards.
 *
 *     node --test tests/admin-two-factor.test.mjs
 *
 * Runs against an in-memory database through the real admin router.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import os from 'os';
import fs from 'fs';
import path from 'path';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-not-used-anywhere-else';
process.env.RAZORPAY_KEY_ID = 'rzp_test_not_a_real_key';
process.env.RAZORPAY_KEY_SECRET = 'not-a-real-secret';
delete process.env.MONGODB_URI;

process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), 'reditoe-2fa-test-')));

const { default: express } = await import('express');
const { default: request } = await import('supertest');
const { default: mongoose } = await import('mongoose');
const { default: jwt } = await import('jsonwebtoken');
const { MongoMemoryServer } = await import('mongodb-memory-server');
const otp = await import('otplib');
const { default: adminRoutes } = await import('../routes/admin/index.js');
const { protect, optionalProtect } = await import('../middleware/auth.js');
const { default: User } = await import('../models/User.js');
const { default: Role } = await import('../models/Role.js');

const PASSWORD = 'Test-only-pass-1A!';

const app = express();
app.set('trust proxy', 1); // so each test can come from its own address
app.use(express.json());
app.use('/api/admin', adminRoutes);
app.get('/customer', protect, (req, res) => res.json({ ok: true }));
app.get('/anyone', optionalProtect, (req, res) => res.json({ user: req.user ? 1 : 0 }));

let mongo;
let ip = '10.0.0.1';
const post = (url, body, token) => {
  const r = request(app).post(`/api/admin${url}`).set('X-Forwarded-For', ip);
  if (token) r.set('Authorization', `Bearer ${token}`);
  return r.send(body ?? {});
};
const get = (url, token) =>
  request(app).get(`/api/admin${url}`).set('X-Forwarded-For', ip).set('Authorization', `Bearer ${token}`);

const login = (email, password = PASSWORD) => post('/login', { email, password });
const codeFor = (secret) => otp.generate({ secret });
const wrongCodeFor = async (secret) => {
  const right = Number(await codeFor(secret));
  return String((right + 123457) % 1000000).padStart(6, '0');
};

/** Signs an admin in for the first time. Returns everything they were given. */
const enrol = async (email) => {
  const signIn = await login(email);
  const { challenge } = signIn.body;
  const setup = await post('/auth/2fa/first-setup', { challenge });
  const { secret } = setup.body.data;
  const done = await post('/auth/2fa/first-setup/confirm', { challenge, token: await codeFor(secret) });
  assert.equal(done.status, 200, JSON.stringify(done.body));
  return { secret, challenge, session: done.body.token, codes: done.body.data.recoveryCodes };
};

let supportRole;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('reditoe_2fa_test'));
  supportRole = await Role.create({
    name: 'support_team', displayName: 'Support team', level: 4,
    permissions: [{ resource: 'orders', actions: ['read'] }],
  });
  const mk = (name, extra = {}) =>
    User.create({
      name, email: `${name}@example.test`, password: PASSWORD, role: 'admin', isVerified: true, ...extra,
    });
  await mk('owner');
  await mk('second');
  await mk('third');
  await mk('fourth');
  await mk('support', { rbacRole: supportRole._id });
  await mk('gone', { isBlocked: true });
});

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

test('a password alone never opens the console', async () => {
  const res = await login('owner@example.test');
  assert.equal(res.status, 200);
  assert.equal(res.body.requiresTwoFactorSetup, true);
  assert.equal(res.body.token, undefined);

  // The half-finished sign-in is not a session anywhere.
  assert.equal((await get('/auth/me', res.body.challenge)).status, 401);
  assert.equal((await get('/dashboard', res.body.challenge)).status, 401);
  const asCustomer = await request(app).get('/customer').set('Authorization', `Bearer ${res.body.challenge}`);
  assert.equal(asCustomer.status, 401);
  const asAnyone = await request(app).get('/anyone').set('Authorization', `Bearer ${res.body.challenge}`);
  assert.equal(asAnyone.body.user, 0);
});

test('first sign-in sets it up, and the next one asks for a code', async () => {
  const { challenge } = (await login('owner@example.test')).body;
  const setup = await post('/auth/2fa/first-setup', { challenge });
  assert.equal(setup.status, 200);
  assert.match(setup.body.data.qr, /^data:image\/png;base64,/);
  const { secret } = setup.body.data;

  // A wrong code switches nothing on and does not end the set-up.
  const wrong = await post('/auth/2fa/first-setup/confirm', { challenge, token: await wrongCodeFor(secret) });
  assert.equal(wrong.status, 400);
  assert.equal((await User.findOne({ email: 'owner@example.test' })).twoFactor.enabled, false);

  const done = await post('/auth/2fa/first-setup/confirm', { challenge, token: await codeFor(secret) });
  assert.equal(done.status, 200);
  assert.equal(done.body.data.recoveryCodes.length, 10);
  assert.equal((await get('/auth/me', done.body.token)).status, 200);

  // The set-up token cannot be used again to put a different phone on.
  assert.equal((await post('/auth/2fa/first-setup', { challenge })).status, 401);

  const again = await login('owner@example.test');
  assert.equal(again.body.requiresTwoFactor, true);
  assert.equal(again.body.token, undefined);

  // A wrong code is told apart from an expired step, so the screen can stay put.
  const bad = await post('/auth/2fa/verify', { challenge: again.body.challenge, token: await wrongCodeFor(secret) });
  assert.equal(bad.status, 401);
  assert.equal(bad.body.code, undefined);

  const ok = await post('/auth/2fa/verify', { challenge: again.body.challenge, token: await codeFor(secret) });
  assert.equal(ok.status, 200);
  assert.equal((await get('/auth/me', ok.body.token)).status, 200);
});

test('a code from the previous 30 seconds still works', async () => {
  ip = '10.0.0.2';
  const { secret } = await enrol('second@example.test');
  const { challenge } = (await login('second@example.test')).body;
  const earlier = await otp.generate({ secret, epoch: Math.floor(Date.now() / 1000) - 30 });
  assert.equal((await post('/auth/2fa/verify', { challenge, token: earlier })).status, 200);

  const old = await otp.generate({ secret, epoch: Math.floor(Date.now() / 1000) - 300 });
  assert.equal((await post('/auth/2fa/verify', { challenge, token: old })).status, 401);
});

test('a recovery code works once', async () => {
  ip = '10.0.0.3';
  const { codes } = await enrol('third@example.test');
  const { challenge } = (await login('third@example.test')).body;
  const first = await post('/auth/2fa/verify', { challenge, token: codes[0].toLowerCase() });
  assert.equal(first.status, 200);
  assert.equal(first.body.data.recoveryCodesRemaining, 9);
  assert.equal((await post('/auth/2fa/verify', { challenge, token: codes[0] })).status, 401);
});

test('moving to a new phone needs the password, and the old one works until then', async () => {
  ip = '10.0.0.4';
  const { secret: oldSecret, session, codes } = await enrol('fourth@example.test');

  assert.equal((await post('/auth/2fa/setup', {}, session)).status, 400);
  assert.equal((await post('/auth/2fa/setup', { password: 'nope' }, session)).status, 400);
  // There is no way to simply switch it off.
  assert.equal((await post('/auth/2fa/disable', { password: PASSWORD }, session)).status, 404);

  const setup = await post('/auth/2fa/setup', { password: PASSWORD }, session);
  assert.equal(setup.status, 200);
  const newSecret = setup.body.data.secret;

  const midway = (await login('fourth@example.test')).body.challenge;
  assert.equal((await post('/auth/2fa/verify', { challenge: midway, token: await codeFor(oldSecret) })).status, 200);

  const enabled = await post('/auth/2fa/enable', { token: await codeFor(newSecret) }, session);
  assert.equal(enabled.status, 200);
  assert.equal(enabled.body.data.recoveryCodes.length, 10);

  const { challenge } = (await login('fourth@example.test')).body;
  assert.equal((await post('/auth/2fa/verify', { challenge, token: await codeFor(oldSecret) })).status, 401);
  assert.equal((await post('/auth/2fa/verify', { challenge, token: codes[0] })).status, 401);
  assert.equal((await post('/auth/2fa/verify', { challenge, token: await codeFor(newSecret) })).status, 200);
});

test('a Super Admin can reset somebody else, and nobody else can', async () => {
  ip = '10.0.0.5';
  const support = await enrol('support@example.test');
  const supportUser = await User.findOne({ email: 'support@example.test' });
  const owner = await User.findOne({ email: 'owner@example.test' });
  const ownerSession = jwt.sign({ id: String(owner._id) }, process.env.JWT_SECRET);

  assert.equal((await post(`/rbac/users/${owner._id}/reset-2fa`, {}, support.session)).status, 403);
  assert.equal((await post(`/rbac/users/${owner._id}/reset-2fa`, {}, ownerSession)).status, 400);

  const list = await get('/rbac/users', ownerSession);
  const row = list.body.data.users.find((u) => u.email === 'support@example.test');
  assert.equal(row.twoFactor.enabled, true);
  assert.equal(row.twoFactor.secret, undefined);
  assert.equal(row.twoFactor.recoveryCodes, undefined);

  assert.equal((await post(`/rbac/users/${supportUser._id}/reset-2fa`, {}, ownerSession)).status, 200);
  assert.equal((await login('support@example.test')).body.requiresTwoFactorSetup, true);
});

test('a deactivated admin cannot sign in, and an open session stops', async () => {
  ip = '10.0.0.6';
  assert.equal((await login('gone@example.test')).status, 403);

  const second = await User.findOne({ email: 'second@example.test' });
  const session = jwt.sign({ id: String(second._id) }, process.env.JWT_SECRET);
  assert.equal((await get('/auth/me', session)).status, 200);
  await User.updateOne({ _id: second._id }, { isBlocked: true });
  assert.equal((await get('/auth/me', session)).status, 401);
});

test('guessing is stopped after ten wrong tries, right ones are not counted', async () => {
  ip = '10.0.0.7';
  for (let i = 0; i < 12; i += 1) {
    assert.equal((await login('owner@example.test')).status, 200);
  }
  for (let i = 0; i < 10; i += 1) {
    assert.equal((await login('owner@example.test', 'wrong')).status, 401);
  }
  assert.equal((await login('owner@example.test', 'wrong')).status, 429);
});
