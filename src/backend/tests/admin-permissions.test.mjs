/**
 * Admin roles are enforced, and the Orders search and payment filter work.
 *
 *     node --test tests/admin-permissions.test.mjs
 *
 * Runs against an in-memory database through the real admin router. It
 * covers the client's QA report: a new admin was getting Super Admin access,
 * and searching Orders did nothing.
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

process.chdir(fs.mkdtempSync(path.join(os.tmpdir(), 'reditoe-perm-test-')));

const { default: express } = await import('express');
const { default: request } = await import('supertest');
const { default: mongoose } = await import('mongoose');
const { MongoMemoryServer } = await import('mongodb-memory-server');
const { seedTestRestaurant, TEST_OUTLET_ID } = await import('../scripts/seed-test-restaurant.mjs');
const { default: adminRoutes } = await import('../routes/admin/index.js');
const { signToken } = await import('../utils/jwt.js');
const { default: User } = await import('../models/User.js');
const { default: Role } = await import('../models/Role.js');
const { default: Restaurant } = await import('../models/Restaurant.js');
const { default: Order } = await import('../models/Order.js');
const { default: FoodItem } = await import('../models/FoodItem.js');

const app = express();
app.use(express.json());
app.use('/api/admin', adminRoutes);

let mongo;
let order;
let supportRole;
const tok = {};
const call = (method, url, who, body) => {
  const r = request(app)[method](`/api/admin${url}`).set('Authorization', `Bearer ${tok[who]}`);
  return body ? r.send(body) : r;
};

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('reditoe_perm_test'));
  const mk = (name, phone, role, extra = {}) =>
    User.create({
      name, email: `${role}${phone}@example.test`, phone, password: 'not-used-anywhere-1A!',
      role, isVerified: true, ...extra,
    });

  const owner = await mk('Owner Admin', '9300000000', 'admin');
  const customer = await mk('Priya Sharma', '9333333333', 'user');
  await mk('Test Vendor', '9311111111', 'vendor');

  supportRole = await Role.create({
    name: 'support_team', displayName: 'Support team', level: 4,
    permissions: [{ resource: 'orders', actions: ['read'] }, { resource: 'dashboard', actions: ['read'] }],
  });
  const superRole = await Role.create({
    name: 'super_admin', displayName: 'Super Admin', level: 1,
    permissions: [{ resource: 'users', actions: ['read'] }],
  });
  const doomedRole = await Role.create({
    name: 'doomed', displayName: 'Deleted later', level: 5,
    permissions: [{ resource: 'orders', actions: ['read'] }],
  });

  const support = await mk('Support Person', '9300000001', 'admin', { rbacRole: supportRole._id });
  const superAdmin = await mk('Super Person', '9300000002', 'admin', { rbacRole: superRole._id });
  const orphan = await mk('Orphan Person', '9300000003', 'admin', { rbacRole: doomedRole._id });
  await Role.deleteOne({ _id: doomedRole._id });

  Object.assign(tok, {
    owner: signToken(owner._id),
    support: signToken(support._id),
    super: signToken(superAdmin._id),
    orphan: signToken(orphan._id),
  });

  await seedTestRestaurant(
    { latitude: 26.91, longitude: 80.942, vendor: '9311111111', customer: '9333333333' },
    { apply: true }
  );
  const restaurant = await Restaurant.findOne({ outletId: TEST_OUTLET_ID });
  const food = await FoodItem.findOne({ restaurantId: restaurant._id });
  const base = {
    userId: customer._id, restaurantId: restaurant._id, status: 'Delivered',
    items: [{ foodItemId: food._id, name: 'Biriyani', quantity: 1, price: 100 }],
    subtotal: 100, total: 130,
    deliveryAddress: { street: 'Sitapur Road', city: 'Lucknow', state: 'Uttar Pradesh', zipCode: '226021' },
  };
  order = await Order.create({ ...base, paymentMethod: 'cod' });
  await Order.create({ ...base, paymentMethod: 'razorpay' });
});

after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

/* ── #18: roles are enforced ────────────────────────────────────────────── */

test('the owner account still has full access', async () => {
  assert.equal((await call('get', '/users', 'owner')).status, 200);
  assert.equal((await call('get', '/rbac/roles', 'owner')).status, 200);
});

test('a role-limited admin can open only what the role allows', async () => {
  assert.equal((await call('get', '/orders', 'support')).status, 200);
  for (const url of ['/users', '/settings', '/payments', '/coupons', '/riders']) {
    const res = await call('get', url, 'support');
    assert.equal(res.status, 403, `${url} should be refused`);
    assert.equal(res.body.code, 'NO_PERMISSION', `${url} refusal must not look like a lost session`);
  }
});

test('read-only on orders does not allow changing one', async () => {
  const res = await call('patch', `/orders/${order._id}/status`, 'support', { status: 'Cancelled' });
  assert.equal(res.status, 403);
  assert.equal((await Order.findById(order._id)).status, 'Delivered');
});

test('only full access can manage roles and admin accounts', async () => {
  assert.equal((await call('get', '/rbac/roles', 'support')).status, 403);
  const made = await call('post', '/rbac/users', 'support', {
    name: 'Sneaky', email: 'sneaky@example.test', password: 'Sneaky-pass-123!', roleId: supportRole._id,
  });
  assert.equal(made.status, 403);
  assert.equal(await User.exists({ email: 'sneaky@example.test' }), null);
  // But anyone can ask what they themselves may do.
  const mine = await call('get', '/rbac/permissions', 'support');
  assert.equal(mine.status, 200);
  assert.deepEqual(mine.body.data.permissions.sort(), ['dashboard:read', 'orders:read']);
});

test('an account made from Users & Roles gets its role, not Super Admin', async () => {
  const made = await call('post', '/rbac/users', 'owner', {
    name: 'New Support', email: 'newsupport@example.test', password: 'New-support-123!', roleId: supportRole._id,
  });
  assert.equal(made.status, 201);
  tok.fresh = signToken(made.body.data.user._id);
  assert.equal((await call('get', '/orders', 'fresh')).status, 200);
  assert.equal((await call('get', '/users', 'fresh')).status, 403);
  assert.equal((await call('get', '/rbac/users', 'fresh')).status, 403);
});

test('the Super Admin role has full access', async () => {
  assert.equal((await call('get', '/settings', 'super')).status, 200);
  assert.equal((await call('get', '/rbac/roles', 'super')).status, 200);
});

test('an account whose role was deleted gets nothing', async () => {
  const res = await call('get', '/orders', 'orphan');
  assert.equal(res.status, 403);
});

test('the console is told which menus to show', async () => {
  const res = await call('get', '/auth/me', 'support');
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data.user.permissions.sort(), ['dashboard:read', 'orders:read']);
  const own = await call('get', '/auth/me', 'owner');
  assert.deepEqual(own.body.data.user.permissions, ['*']);
});

/* ── #17: Orders search and payment filter ──────────────────────────────── */

test('search finds orders by customer name, phone and order number', async () => {
  for (const q of ['priya', '93333', order.orderNumber]) {
    const res = await call('get', `/orders?search=${encodeURIComponent(q)}`, 'owner');
    assert.equal(res.status, 200);
    assert.ok(res.body.total >= 1, `"${q}" should find the order`);
  }
  const res = await call('get', `/orders?search=${encodeURIComponent(order.orderNumber)}`, 'owner');
  assert.equal(res.body.total, 1);
  const none = await call('get', '/orders?search=nobody-by-this-name', 'owner');
  assert.equal(none.body.total, 0);
});

test('payment filter narrows the list', async () => {
  const cod = await call('get', '/orders?paymentMethod=COD', 'owner');
  assert.equal(cod.body.total, 1);
  assert.equal(cod.body.data.orders[0].paymentMethod, 'cod');
  const online = await call('get', '/orders?paymentMethod=Online', 'owner');
  assert.equal(online.body.total, 1);
  assert.equal(online.body.data.orders[0].paymentMethod, 'razorpay');
  const all = await call('get', '/orders', 'owner');
  assert.equal(all.body.total, 2);
});
