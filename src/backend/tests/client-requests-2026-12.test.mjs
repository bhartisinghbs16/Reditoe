/**
 * The client's December 2026 requests that live on the server:
 *
 *  - coupons issued to particular customers are seen and used by them alone
 *  - a deleted customer stays visible to admins, marked deleted, with the
 *    details they had, while their number is free to sign up again
 *
 *     node --test tests/client-requests-2026-12.test.mjs
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-not-used-anywhere-else';
delete process.env.MONGODB_URI;

const { default: express } = await import('express');
const { default: request } = await import('supertest');
const { default: mongoose } = await import('mongoose');
const { default: jwt } = await import('jsonwebtoken');
const { MongoMemoryServer } = await import('mongodb-memory-server');

const { optionalProtect } = await import('../middleware/auth.js');
const { getAvailableCoupons, validateCoupon } = await import('../controllers/user/couponController.js');
const { createCoupon } = await import('../controllers/admin/adminCouponController.js');
const { getUsers } = await import('../controllers/admin/adminUserController.js');
const { anonymiseAccount } = await import('../controllers/accountDeletionController.js');
const { default: User } = await import('../models/User.js');
const { default: Coupon } = await import('../models/Coupon.js');

const asUser = async (req, _res, next) => {
  req.user = await User.findById(req.headers['x-user-id']);
  next();
};

const app = express();
app.use(express.json());
app.get('/coupons', optionalProtect, getAvailableCoupons);
app.post('/coupons/validate', asUser, validateCoupon);
app.post('/admin/coupons', asUser, createCoupon);
app.get('/admin/users', asUser, getUsers);

let mongo;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('reditoe_client_requests_test'));
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

let asha;
let ravi;
let admin;
beforeEach(async () => {
  await Promise.all([User.deleteMany({}), Coupon.deleteMany({})]);
  const make = (name, phone, role = 'user') =>
    User.create({
      name,
      email: `${name.toLowerCase()}@example.test`,
      phone,
      role,
      password: 'not-used-anywhere-1A!',
    });
  asha = await make('Asha', '+919876543210');
  ravi = await make('Ravi', '+919812345678');
  admin = await make('Admin', '+919800000000', 'admin');
});

const tokenFor = (user) => jwt.sign({ id: String(user._id) }, process.env.JWT_SECRET);
const window = () => ({ startDate: new Date(Date.now() - 60_000), endDate: new Date(Date.now() + 86_400_000) });

describe('coupons issued to a customer', () => {
  beforeEach(async () => {
    await Coupon.create({ code: 'EVERYONE', name: 'For all', type: 'flat', discountValue: 20, createdBy: admin._id, ...window() });
    await Coupon.create({
      code: 'ASHAONLY',
      name: 'In place of a refund',
      type: 'flat',
      discountValue: 50,
      createdBy: admin._id,
      isPublic: false,
      assignedUsers: [asha._id],
      ...window(),
    });
  });

  const codes = (res) => res.body.data.coupons.map((c) => c.code).sort();

  test('nobody signed in sees only the coupon for everyone', async () => {
    assert.deepEqual(codes(await request(app).get('/coupons')), ['EVERYONE']);
  });

  test('the customer it was issued to sees it, marked as theirs', async () => {
    const res = await request(app).get('/coupons').set('Authorization', `Bearer ${tokenFor(asha)}`);
    assert.deepEqual(codes(res), ['ASHAONLY', 'EVERYONE']);
    const mine = res.body.data.coupons.find((c) => c.code === 'ASHAONLY');
    assert.equal(mine.issuedToYou, true);
    assert.equal(mine.assignedUsers, undefined, 'the list never carries other customers ids');
  });

  test('another customer neither sees nor can use it', async () => {
    const res = await request(app).get('/coupons').set('Authorization', `Bearer ${tokenFor(ravi)}`);
    assert.deepEqual(codes(res), ['EVERYONE']);
    const tried = await request(app)
      .post('/coupons/validate')
      .set('x-user-id', String(ravi._id))
      .send({ code: 'ASHAONLY', orderSubtotal: 300 });
    assert.equal(tried.status, 404);
    const own = await request(app)
      .post('/coupons/validate')
      .set('x-user-id', String(asha._id))
      .send({ code: 'ASHAONLY', orderSubtotal: 300 });
    assert.equal(own.status, 200, JSON.stringify(own.body));
  });

  test('a bad token is treated as nobody, not refused', async () => {
    const res = await request(app).get('/coupons').set('Authorization', 'Bearer not-a-token');
    assert.equal(res.status, 200);
    assert.deepEqual(codes(res), ['EVERYONE']);
  });

  test('the admin issues a coupon by phone number, and an unknown number is refused', async () => {
    const body = {
      code: 'GOODWILL',
      title: 'Goodwill',
      discountType: 'flat',
      discountValue: 30,
      validTill: new Date(Date.now() + 86_400_000).toISOString(),
    };
    const ok = await request(app)
      .post('/admin/coupons')
      .set('x-user-id', String(admin._id))
      .send({ ...body, assignedTo: ['98123 45678'] });
    assert.equal(ok.status, 201, JSON.stringify(ok.body));
    const saved = await Coupon.findOne({ code: 'GOODWILL' });
    assert.deepEqual(saved.assignedUsers.map(String), [String(ravi._id)]);

    const bad = await request(app)
      .post('/admin/coupons')
      .set('x-user-id', String(admin._id))
      .send({ ...body, code: 'GOODWILL2', assignedTo: ['9000000001'] });
    assert.equal(bad.status, 400);
    assert.match(bad.body.message, /9000000001/);
  });
});

describe('a deleted customer in the admin panel', () => {
  test('is kept, marked deleted, with the number and email they had', async () => {
    await anonymiseAccount(asha);
    const res = await request(app).get('/admin/users?status=deleted').set('x-user-id', String(admin._id));
    assert.equal(res.status, 200);
    assert.equal(res.body.data.users.length, 1);
    const row = res.body.data.users[0];
    assert.equal(row.isDeleted, true);
    assert.equal(row.name, 'Asha');
    assert.equal(row.phone, '+919876543210');
    assert.equal(row.email, 'asha@example.test');

    // Not among the active customers, and found by the old number.
    const active = await request(app).get('/admin/users?status=active').set('x-user-id', String(admin._id));
    assert.ok(!active.body.data.users.some((u) => u._id === String(asha._id)));
    const found = await request(app).get('/admin/users?search=9876543210').set('x-user-id', String(admin._id));
    assert.equal(found.body.data.users.length, 1);

    // The live record no longer holds the number, so it can register anew.
    const live = await User.findById(asha._id);
    assert.notEqual(live.phone, '+919876543210');
  });
});
