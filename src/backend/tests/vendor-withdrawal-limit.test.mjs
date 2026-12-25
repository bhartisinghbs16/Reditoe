/**
 * A restaurant can take out what it has earned, once, and no more.
 *
 *     node --test tests/vendor-withdrawal-limit.test.mjs
 */
import { test, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-not-used-anywhere-else';
process.env.RAZORPAY_KEY_ID = 'rzp_test_not_a_real_key';
process.env.RAZORPAY_KEY_SECRET = 'not-a-real-secret';
process.env.RAZORPAY_ACCOUNT_NUMBER = '0000000000';
delete process.env.MONGODB_URI;

const { default: express } = await import('express');
const { default: request } = await import('supertest');
const { default: mongoose } = await import('mongoose');
const { MongoMemoryServer } = await import('mongodb-memory-server');
const { signToken } = await import('../utils/jwt.js');
const { default: vendorRoutes } = await import('../routes/vendorRoutes.js');
const { default: User } = await import('../models/User.js');
const { default: Restaurant } = await import('../models/Restaurant.js');
const { default: VendorSettlement } = await import('../models/VendorSettlement.js');
const { default: VendorWithdrawal } = await import('../models/VendorWithdrawal.js');

const app = express();
app.use(express.json());
app.use('/vendor', vendorRoutes);

let mongo; let vendor; let shop; let bearer;
/** What the pretend bank was asked to send. No request leaves this process. */
let sent = []; let bankAnswer = 'queued'; let bankDown = false;
globalThis.fetch = async (url, options = {}) => {
  assert.match(String(url), /razorpay/);
  if (!String(url).endsWith('/payouts')) return { ok: true, json: async () => ({ id: 'x_1' }) };
  if (bankDown) throw new Error('bank unreachable');
  sent.push(JSON.parse(options.body).amount / 100);
  return { ok: true, json: async () => ({ id: `pout_${sent.length}`, status: bankAnswer }) };
};

const post = (path, body) => request(app).post(`/vendor/withdrawals${path}`).set('Authorization', bearer).send(body);
let made = 0;
const earned = (amount, status = 'approved') => VendorSettlement.collection.insertOne({
  settlementNumber: `S-${(made += 1)}`,
  vendorId: vendor._id, restaurantId: shop._id, status, summary: { finalAmount: amount }, items: [], createdAt: new Date(),
});

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('limit'));
  vendor = await User.create({ name: 'owner', role: 'vendor', phone: '9800000003', email: 'owner@example.test', password: 'Password@1' });
  await User.collection.updateOne({ _id: vendor._id }, { $set: { bankDetails: { accountHolderName: 'Owner', accountNumber: '1234567890', ifsc: 'HDFC0000001', bankName: 'HDFC' } } });
  shop = await Restaurant.create({
    name: 'Kitchen', owner: vendor._id, phone: '9800000004', email: 'kitchen@example.test', cuisine: ['Indian'],
    address: { street: 'A', city: 'Lucknow', state: 'UP', pincode: '226001', coordinates: { latitude: 26.85, longitude: 80.95 } },
    isActive: true, isEnabled: true, status: 'approved', kycStatus: 'approved', approvalStatus: 'approved',
  });
  bearer = `Bearer ${signToken(vendor._id, 'vendor')}`;
});
beforeEach(async () => {
  sent = []; bankAnswer = 'queued'; bankDown = false;
  await Promise.all([VendorWithdrawal.deleteMany(), VendorSettlement.deleteMany()]);
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });

test('Nothing settled, nothing to withdraw', async () => {
  await earned(5000, 'pending');
  const res = await post('', { amount: 500 });
  assert.equal(res.status, 400, JSON.stringify(res.body));
  assert.match(res.body.message, /no settled earnings/);
  assert.deepEqual(sent, []);
  assert.equal(await VendorWithdrawal.countDocuments(), 0);
});

test('Asking for more than is owed is refused; the full amount goes through', async () => {
  await earned(400.1); await earned(400.2);
  const over = await post('', { amount: 801 });
  assert.equal(over.status, 400);
  assert.match(over.body.message, /up to ₹800\.3/);
  assert.equal((await post('', { amount: 800.3 })).status, 201);
  assert.deepEqual(sent, [800.3]);
});

test('What was already taken out counts against the limit', async () => {
  bankAnswer = 'processed';
  await earned(1000);
  assert.equal((await post('', { amount: 700 })).status, 201);
  assert.equal((await post('', { amount: 700 })).status, 400);
  assert.equal((await post('', { amount: 300 })).status, 201);
  assert.deepEqual(sent, [700, 300]);
});

test('Many requests at the same moment never send more than is owed', async () => {
  await earned(600);
  await Promise.all(Array.from({ length: 6 }, () => post('', { amount: 600 })));
  assert.ok(sent.length <= 1, `sent ${sent}`);
  // Whichever way it fell, the restaurant can still get its money once.
  if (!sent.length) assert.equal((await post('', { amount: 600 })).status, 201);
  assert.deepEqual(sent, [600]);
});

test('A withdrawal already sent to the bank cannot be sent again', async () => {
  await earned(500);
  const { body } = await post('', { amount: 500 });
  const id = body.data.withdrawal._id;
  assert.equal((await post('/process-payout', { withdrawalId: id })).status, 400);
  assert.deepEqual(sent, [500]);
});

test('An approved withdrawal is sent once, even asked for twice together, and a failure can be retried', async () => {
  await earned(500);
  const bank = { accountHolderName: 'Owner', accountNumber: '1234567890', ifsc: 'HDFC0000001', bankName: 'HDFC' };
  const row = await VendorWithdrawal.create({ withdrawalId: 'W1', vendorId: vendor._id, restaurantId: shop._id, amount: 500, bankDetailsSnapshot: bank, status: 'approved' });
  bankDown = true;
  assert.equal((await post('/process-payout', { withdrawalId: row._id })).status, 500);
  bankDown = false;
  await Promise.all([1, 2, 3].map(() => post('/process-payout', { withdrawalId: row._id })));
  assert.deepEqual(sent, [500]);
});

test('An approved withdrawal above what was earned is not sent', async () => {
  await earned(100);
  const bank = { accountHolderName: 'Owner', accountNumber: '1234567890', ifsc: 'HDFC0000001', bankName: 'HDFC' };
  const row = await VendorWithdrawal.create({ withdrawalId: 'W2', vendorId: vendor._id, restaurantId: shop._id, amount: 500, bankDetailsSnapshot: bank, status: 'approved' });
  assert.equal((await post('/process-payout', { withdrawalId: row._id })).status, 400);
  assert.deepEqual(sent, []);
});
