/**
 * Vendor offers and admin coupon audiences, through the real routes.
 *
 *     node --test tests/offers-and-audience.test.mjs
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

const home = process.cwd();
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'reditoe-offers-'));
process.chdir(scratch);

const { default: express } = await import('express');
const { default: request } = await import('supertest');
const { default: mongoose } = await import('mongoose');
const { MongoMemoryServer } = await import('mongodb-memory-server');
const { seedTestRestaurant, TEST_OUTLET_ID } = await import('../scripts/seed-test-restaurant.mjs');
const { default: vendorRoutes } = await import('../routes/vendorRoutes.js');
const { default: orderRoutes } = await import('../routes/orderRoutes.js');
const { default: adminCoupons } = await import('../routes/admin/couponRoutes.js');
const { adminProtect } = await import('../middleware/adminAuth.js');
const { signToken } = await import('../utils/jwt.js');
const { default: User } = await import('../models/User.js');
const { default: Restaurant } = await import('../models/Restaurant.js');
const { default: Coupon } = await import('../models/Coupon.js');
await import('../models/Role.js');

const app = express();
app.use(express.json());
app.use('/api/vendor', vendorRoutes);
app.use('/api/orders', orderRoutes);
app.use('/admin/coupons', adminProtect, adminCoupons);

const tok = {};
let mongo;
let restaurant;
let customer;
const elsewhere = new mongoose.Types.ObjectId();
const call = (who, method, url, body) => {
  const r = request(app)[method](url);
  if (who) r.set('Authorization', `Bearer ${tok[who]}`);
  return body ? r.send(body) : r;
};
const day = (offset) => new Date(Date.now() + offset * 86400000)
  .toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const codesSeen = async (who, restaurantId) => {
  const res = await call(who, 'get', `/api/orders/coupons${restaurantId ? `?restaurantId=${restaurantId}` : ''}`);
  assert.equal(res.status, 200);
  return res.body.data.coupons.map((c) => c.code);
};

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('reditoe_offers_test'));
  await Coupon.init();
  const mk = (name, phone, role) => User.create({
    name, email: `${role}${phone}@example.test`, phone, password: 'not-used-anywhere-1A!', role, isVerified: true,
  });
  customer = await mk('Asha Rao', '9222222222', 'user');
  const other = await mk('Ravi Kumar', '9222222223', 'user');
  const vendor = await mk('Test Vendor', '9211111111', 'vendor');
  const admin = await mk('Test Admin', '9200000000', 'admin');
  Object.assign(tok, {
    customer: signToken(customer._id), other: signToken(other._id),
    vendor: signToken(vendor._id), admin: signToken(admin._id),
  });
  await seedTestRestaurant(
    { latitude: 26.91, longitude: 80.942, vendor: '9211111111', customer: '9222222222' }, { apply: true }
  );
  restaurant = await Restaurant.findOne({ outletId: TEST_OUTLET_ID });
});

after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
  process.chdir(home);
  fs.rmSync(scratch, { recursive: true, force: true });
});

let offerId;

test('a vendor creates a rupees-off offer, and a bad one is refused with the reason', async () => {
  const ok = await call('vendor', 'post', '/api/vendor/coupons', {
    code: 'flat50', discountType: 'fixed', discountValue: 50, minOrderAmount: 200, expiryDate: day(0),
  });
  assert.equal(ok.status, 201, JSON.stringify(ok.body));
  const saved = await Coupon.findOne({ code: 'FLAT50' });
  offerId = String(saved._id);
  assert.equal(saved.type, 'flat');
  // Good until midnight in India on its last day, not until 5:30 in the morning.
  assert.equal(saved.endDate.toISOString().slice(11), '18:29:59.999Z');

  const twice = await call('vendor', 'post', '/api/vendor/coupons', {
    code: 'FLAT50', discountType: 'percentage', discountValue: 10, expiryDate: day(3),
  });
  assert.equal(twice.status, 400);
  assert.match(twice.body.message, /already exists/);
  const silly = await call('vendor', 'post', '/api/vendor/coupons', {
    code: 'TOOMUCH', discountType: 'percentage', discountValue: 150, expiryDate: day(3),
  });
  assert.equal(silly.status, 400);
  assert.match(silly.body.message, /100/);
});

test('an active offer shows for its restaurant and works at checkout', async () => {
  assert.ok((await codesSeen(null, restaurant._id)).includes('FLAT50'));
  assert.ok(!(await codesSeen(null, elsewhere)).includes('FLAT50'));
  const used = await call('customer', 'post', '/api/orders/coupons/validate', {
    code: 'FLAT50', orderSubtotal: 300, orderTotal: 300, restaurantId: restaurant._id,
  });
  assert.equal(used.status, 200, JSON.stringify(used.body));
  const small = await call('customer', 'post', '/api/orders/coupons/validate', {
    code: 'FLAT50', orderSubtotal: 100, orderTotal: 100, restaurantId: restaurant._id,
  });
  assert.equal(small.status, 400);
});

test('the vendor edits, deactivates and deletes it', async () => {
  const edit = await call('vendor', 'put', `/api/vendor/coupons/${offerId}`, {
    code: 'FLAT50', discountType: 'fixed', discountValue: 75, minOrderAmount: 200, expiryDate: day(5),
  });
  assert.equal(edit.status, 200, JSON.stringify(edit.body));
  assert.equal((await Coupon.findById(offerId)).discountValue, 75);

  assert.equal((await call('vendor', 'patch', `/api/vendor/coupons/${offerId}/toggle`)).status, 200);
  assert.ok(!(await codesSeen(null, restaurant._id)).includes('FLAT50'));
  assert.equal((await call('vendor', 'delete', `/api/vendor/coupons/${offerId}`)).status, 200);
  assert.equal(await Coupon.findById(offerId), null);
});

test('the admin picks an audience, and only that audience gets the coupon', async () => {
  const make = (code, extra) => call('admin', 'post', '/admin/coupons', {
    code, name: code, discountType: 'percentage', discountValue: 10, validTill: day(5), ...extra,
  });
  for (const audience of ['all', 'all_vendors', 'all_users']) {
    const res = await make(audience.replace('_', '').toUpperCase(), { audience });
    assert.equal(res.status, 201, JSON.stringify(res.body));
  }
  assert.match((await make('NOBODY', { audience: 'others' })).body.message, /at least one/);
  assert.equal((await make('PICKED', { audience: 'others', userIds: [String(customer._id)] })).status, 201);
  assert.equal(
    (await make('HERE', { audience: 'others', vendorIds: [String(restaurant._id)] })).status, 201
  );

  assert.ok((await codesSeen('customer')).includes('PICKED'));
  assert.ok(!(await codesSeen('other')).includes('PICKED'));
  assert.ok((await codesSeen('other', restaurant._id)).includes('HERE'));
  assert.ok(!(await codesSeen('other', elsewhere)).includes('HERE'));

  const mine = await call('vendor', 'get', '/api/vendor/coupons');
  const listed = JSON.stringify(mine.body);
  assert.match(listed, /"ALLVENDORS"/);
  assert.doesNotMatch(listed, /"ALLUSERS"/);

  // Reditoe's coupon is not the vendor's to remove.
  const theirs = await Coupon.findOne({ code: 'HERE' });
  assert.equal((await call('vendor', 'delete', `/api/vendor/coupons/${theirs._id}`)).status, 403);
});

test('the picker finds vendors and users by name, mobile number and ID', async () => {
  const find = async (type, search) => {
    const res = await call('admin', 'get', `/admin/coupons/recipients?type=${type}&search=${encodeURIComponent(search)}`);
    assert.equal(res.status, 200);
    return JSON.stringify(res.body);
  };
  for (const search of ['asha', '9222222222', String(customer._id)]) {
    assert.match(await find('user', search), /Asha Rao/, search);
  }
  for (const search of [restaurant.name.slice(0, 5), '9211111111', TEST_OUTLET_ID]) {
    assert.ok((await find('vendor', search)).includes(String(restaurant._id)), search);
  }
  assert.doesNotMatch(await find('user', '('), /Asha/);
});
