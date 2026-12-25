/**
 * The admin's Settings page: what is saved is what comes back, and each switch
 * changes what a customer or a new partner can do.
 *
 *     node --test tests/admin-settings-controls.test.mjs
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-not-used-anywhere-else';
process.env.RAZORPAY_KEY_ID = 'rzp_test_not_a_real_key';
process.env.RAZORPAY_KEY_SECRET = 'not-a-real-secret';
delete process.env.MONGODB_URI;

const { default: express } = await import('express');
const { default: request } = await import('supertest');
const { default: mongoose } = await import('mongoose');
const { MongoMemoryServer } = await import('mongodb-memory-server');
const { signToken } = await import('../utils/jwt.js');
const { default: adminRoutes } = await import('../routes/admin/index.js');
const { default: vendorRoutes } = await import('../routes/vendorRoutes.js');
const { default: riderRoutes } = await import('../routes/riderRoutes.js');
const { default: orderRoutes } = await import('../routes/orderRoutes.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: Restaurant } = await import('../models/Restaurant.js');
const { default: FoodItem } = await import('../models/FoodItem.js');
const { default: Settings } = await import('../models/Settings.js');

const app = express();
app.use(express.json());
app.use('/admin', adminRoutes);
app.use('/vendor', vendorRoutes);
app.use('/rider', riderRoutes);
app.use('/orders', orderRoutes);

let mongo; let admin; let customer; let shop; let dish;
const auth = (user, role) => `Bearer ${signToken(user._id, role)}`;
const save = (body) => request(app).put('/admin/settings').set('Authorization', auth(admin, 'admin')).send(body);
const load = async () => (await request(app).get('/admin/settings').set('Authorization', auth(admin, 'admin'))).body.data.settings;
const order = (paymentMethod = 'cod') =>
  request(app).post('/orders/create').set('Authorization', auth(customer, 'user')).send({
    restaurantId: shop._id, paymentMethod,
    items: [{ foodItemId: dish._id, quantity: 1 }],
    deliveryAddress: { address: 'Home', city: 'Lucknow', coordinates: { latitude: 26.851, longitude: 80.951 } },
  });

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('controls'));
  const person = (name, role, phone) => User.create({ name, role, phone, email: `${name}@example.test`, password: 'Password@1' });
  admin = await person('boss', 'admin', '9800000001');
  customer = await person('asha', 'user', '9800000002');
  customer.codEnabled = true;
  await customer.save();
  const owner = await person('owner', 'vendor', '9800000003');
  shop = await Restaurant.create({
    name: 'Kitchen', owner: owner._id, phone: '9800000004', email: 'kitchen@example.test', cuisine: ['Indian'],
    address: { street: 'A', city: 'Lucknow', state: 'UP', pincode: '226001', coordinates: { latitude: 26.85, longitude: 80.95 } },
    isActive: true, isEnabled: true, isOpen: true, isOnline: true, status: 'approved', kycStatus: 'approved', approvalStatus: 'approved',
  });
  dish = await FoodItem.create({ name: 'Dal', price: 120, category: 'Main', restaurantId: shop._id, isAvailable: true, approvalStatus: 'approved' });
});
beforeEach(async () => { await Promise.all([Settings.deleteMany(), Order.deleteMany()]); });
after(async () => { await mongoose.disconnect(); await mongo.stop(); });

test('With nothing saved the page shows the real defaults and ordering works', async () => {
  const settings = await load();
  assert.equal(settings.platformControls.ordersEnabled, true);
  assert.equal(settings.distancePricing.baseFee, 30);
  assert.equal(settings.auditTrail, undefined);
  const res = await order();
  assert.equal(res.status, 201, JSON.stringify(res.body));
});

test('What is saved comes back, and other sections are left alone', async () => {
  await save({ distancePricing: { baseFee: 45, maxDeliveryKm: 8 } });
  const res = await save({ platformControls: { minimumOrderValue: 99 } });
  assert.equal(res.status, 200);
  const settings = await load();
  assert.equal(settings.platformControls.minimumOrderValue, 99);
  assert.equal(settings.platformControls.ordersEnabled, true);
  assert.equal(settings.distancePricing.baseFee, 45);
  assert.equal(settings.distancePricing.maxDeliveryKm, 8);
  await save({ distancePricing: { maxDeliveryKm: null } });
  assert.equal((await load()).distancePricing.maxDeliveryKm, null);
});

test('Pausing orders refuses new ones and saves nothing', async () => {
  await save({ platformControls: { ordersEnabled: false } });
  const res = await order();
  assert.equal(res.status, 503);
  assert.equal(res.body.code, 'orders_paused');
  assert.equal(await Order.countDocuments(), 0);
});

test('A basket under the smallest order is refused, one at it is not', async () => {
  await save({ platformControls: { minimumOrderValue: 121 } });
  const res = await order();
  assert.equal(res.status, 400);
  assert.match(res.body.message, /₹121/);
  await save({ platformControls: { minimumOrderValue: 120 } });
  assert.equal((await order()).status, 201);
});

test('Cash and online payment can each be switched off', async () => {
  await save({ platformControls: { codEnabled: false } });
  assert.equal((await order('cod')).body.code, 'cod_not_allowed');
  assert.equal((await order('razorpay')).status, 201);
  await save({ platformControls: { codEnabled: true, onlinePaymentsEnabled: false } });
  assert.equal((await order('razorpay')).body.code, 'online_payment_off');
  assert.equal((await order('cod')).status, 201);
});

test('Closed sign-ups are refused; open ones reach the form checks', async () => {
  for (const path of ['/vendor/register', '/rider/register']) {
    await save({ platformControls: { vendorSignupEnabled: false, riderSignupEnabled: false } });
    const closed = await request(app).post(path).send({});
    assert.equal(closed.body.code, 'signup_closed', path);
    await save({ platformControls: { vendorSignupEnabled: true, riderSignupEnabled: true } });
    const open = await request(app).post(path).send({});
    assert.notEqual(open.body.code, 'signup_closed', path);
  }
});
