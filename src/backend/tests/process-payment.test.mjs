/**
 * Process Payment, through the real routes.
 *
 *     node --test tests/process-payment.test.mjs
 *
 * An admin processes a billing period; the restaurant and the delivery
 * partner then find their own documents in their apps, and nobody else's.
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
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'reditoe-process-payment-'));
process.chdir(scratch);

const { default: express } = await import('express');
const { default: request } = await import('supertest');
const { default: mongoose } = await import('mongoose');
const { MongoMemoryServer } = await import('mongodb-memory-server');
const { seedTestRestaurant, TEST_OUTLET_ID } = await import('../scripts/seed-test-restaurant.mjs');
const { default: vendorRoutes } = await import('../routes/vendorRoutes.js');
const { default: riderRoutes } = await import('../routes/riderRoutes.js');
const { default: invoiceRoutes } = await import('../routes/admin/invoiceRoutes.js');
const { signToken } = await import('../utils/jwt.js');
const { default: User } = await import('../models/User.js');
const { default: Restaurant } = await import('../models/Restaurant.js');
const { default: FoodItem } = await import('../models/FoodItem.js');
const { default: Order } = await import('../models/Order.js');
const { default: Invoice } = await import('../models/Invoice.js');
const { default: RiderEarning } = await import('../models/RiderEarning.js');
const { default: RiderWallet } = await import('../models/RiderWallet.js');
const { default: PaymentStatement } = await import('../models/PaymentStatement.js');
await import('../models/Role.js');

const app = express();
app.use(express.json());
app.use('/api/vendor', vendorRoutes);
app.use('/api/rider', riderRoutes);
app.use('/admin/invoices', invoiceRoutes);

const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const tok = {};
let mongo;
let restaurant;
let rider;
let makeOrder;

const as = (who, r) => r.set('Authorization', `Bearer ${tok[who]}`);
const get = (who, url) => as(who, request(app).get(url));
const run = (body = {}, who = 'admin') =>
  as(who, request(app).post('/admin/invoices/process-payment')).send({ from: today, to: today, ...body });
const pdf = (r) => r.buffer(true).parse((res, cb) => {
  const parts = [];
  res.on('data', (c) => parts.push(c));
  res.on('end', () => cb(null, Buffer.concat(parts)));
});
const pages = (res) => {
  assert.equal(res.status, 200, String(res.body).slice(0, 300));
  assert.match(res.headers['content-type'], /application\/pdf/);
  return (res.body.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
};

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('reditoe_process_payment_test'));
  await PaymentStatement.init();
  await Invoice.init();
  const mk = (name, phone, role, extra = {}) => User.create({
    name, email: `${role}${phone}@example.test`, phone, password: 'not-used-anywhere-1A!',
    role, isVerified: true, ...extra,
  });
  const customer = await mk('Test Customer', '9222222222', 'user');
  const vendor = await mk('Test Vendor', '9211111111', 'vendor');
  const admin = await mk('Test Admin', '9200000000', 'admin');
  rider = await mk('Test Rider', '9233333333', 'rider', { riderId: 'RDR-1042' });
  const otherRider = await mk('Other Rider', '9233333334', 'rider', { riderId: 'RDR-1043' });
  Object.assign(tok, {
    customer: signToken(customer._id), vendor: signToken(vendor._id), admin: signToken(admin._id),
    rider: signToken(rider._id), otherRider: signToken(otherRider._id),
  });
  await seedTestRestaurant(
    { latitude: 26.91, longitude: 80.942, vendor: '9211111111', customer: '9222222222' }, { apply: true }
  );
  restaurant = await Restaurant.findOne({ outletId: TEST_OUTLET_ID });
  const food = await FoodItem.findOne({ restaurantId: restaurant._id });

  makeOrder = async (status, extra = {}) => {
    const order = await Order.create({
      userId: customer._id, restaurantId: restaurant._id, riderId: rider._id,
      items: [{ foodItemId: food._id, name: 'Chicken biriyani', quantity: 2, price: 100 }],
      subtotal: 200, tax: 10, platformFee: 8, deliveryFee: 30, packagingFee: 10, gstAndPackaging: 10,
      paymentMethod: 'cod', total: 258, status,
      deliveryAddress: { street: 'Sitapur Road', city: 'Lucknow', state: 'Uttar Pradesh', zipCode: '226021' },
      ...extra,
    });
    if (status === 'Delivered') {
      await RiderEarning.create({
        riderId: rider._id, orderId: order._id, restaurantId: restaurant._id,
        deliveryFee: 30, commission: 3, incentive: 5, totalEarning: 32, distance: 3.2,
      });
    }
    return order;
  };
  await makeOrder('Delivered');
  await makeOrder('Delivered');
  await makeOrder('Processing');
  await RiderWallet.create({
    riderId: rider._id,
    bonusLedger: [{ type: 'converted', amount: 50, at: new Date() }, { type: 'joining_bonus', amount: 500, at: new Date() }],
  });
});

after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
  process.chdir(home);
  fs.rmSync(scratch, { recursive: true, force: true });
});

test('a bad period or caller is refused with the reason', async () => {
  assert.equal((await run({ from: '2026-10-30', to: '2026-10-01' })).status, 400);
  assert.equal((await run({ from: 'x' })).status, 400);
  assert.match((await run({ to: '2099-01-01' })).body.message, /future/);
  assert.match((await run({ from: '2020-01-01' })).body.message, /at most 93 days/);
  assert.equal((await run({ payees: 'everyone' })).status, 400);
  assert.ok([401, 403].includes((await run({}, 'vendor')).status));
  assert.equal(await PaymentStatement.countDocuments(), 0);
});

test('processing issues the statements and an invoice for every delivered order', async () => {
  const res = await run();
  assert.equal(res.status, 201, JSON.stringify(res.body));
  const { data } = res.body;
  assert.deepEqual([data.vendors, data.riders, data.orderInvoices, data.skipped.length], [1, 1, 2, 0]);

  const vendor = data.statements.find((s) => s.payeeType === 'vendor');
  assert.equal(vendor.orders, 2);
  assert.equal(vendor.gross, 420, 'food and packing for two orders');
  assert.ok(vendor.net > 0 && vendor.net < vendor.gross);
  assert.deepEqual(vendor.documents.map((d) => d.type), ['statement', 'fee_invoice', 'order_invoices']);

  const partner = data.statements.find((s) => s.payeeType === 'rider');
  // Two deliveries at 30 + 5 incentive, and the one bonus that became money.
  assert.equal(partner.gross, 120);
  assert.deepEqual(partner.documents.map((d) => d.type), ['statement']);
  assert.equal(await Invoice.countDocuments({ status: 'paid' }), 2);
});

test('the admin sees the statements and the order invoices, and opens each PDF', async () => {
  const list = await get('admin', '/admin/invoices/payment-statements');
  assert.equal(list.body.total, 2);
  assert.equal((await get('admin', '/admin/invoices')).body.total, 2);
  assert.equal((await get('admin', '/admin/invoices/payment-statements?payeeType=rider')).body.total, 1);
  assert.equal((await get('admin', '/admin/invoices/payment-statements?search=other(')).body.total, 0);

  const vendor = list.body.data.statements.find((s) => s.payeeType === 'vendor');
  const expected = { statement: 4, fee_invoice: 1, order_invoices: 2 };
  for (const [type, count] of Object.entries(expected)) {
    const res = await pdf(get('admin', `/admin/invoices/payment-statements/${vendor.id}/file?type=${type}`));
    assert.equal(pages(res), count, type);
  }
  assert.equal((await get('admin', `/admin/invoices/payment-statements/${vendor.id}/file?type=nope`)).status, 404);
  assert.equal((await get('admin', '/admin/invoices/payment-statements/abc/file')).status, 404);
});

test('the vendor finds and opens only their own documents', async () => {
  const list = await get('vendor', '/api/vendor/payment-statements');
  assert.equal(list.status, 200);
  assert.equal(list.body.data.statements.length, 1);
  const { id, documents } = list.body.data.statements[0];
  for (const { type, part } of documents) {
    const link = await get('vendor', `/api/vendor/payment-statements/${id}/link?type=${type}&part=${part}`);
    assert.equal(link.status, 200);
    assert.ok(pages(await pdf(request(app).get(new URL(link.body.data.url).pathname))) >= 1);
  }
  const partner = await PaymentStatement.findOne({ payeeType: 'rider' });
  assert.equal((await get('vendor', `/api/vendor/payment-statements/${partner._id}/link`)).status, 404);
  assert.equal((await request(app).get('/api/vendor/payment-file/nope')).status, 401);
});

test('the delivery partner finds and opens only their own statement', async () => {
  const list = await get('rider', '/api/rider/payment-statements');
  assert.equal(list.body.data.statements.length, 1);
  const { id } = list.body.data.statements[0];
  const link = await get('rider', `/api/rider/payment-statements/${id}/link`);
  assert.equal(pages(await pdf(request(app).get(new URL(link.body.data.url).pathname))), 2);

  assert.equal((await get('otherRider', '/api/rider/payment-statements')).body.data.statements.length, 0);
  assert.equal((await get('otherRider', `/api/rider/payment-statements/${id}/link`)).status, 404);
});

test('processing again bills nothing twice, and only picks up what is new', async () => {
  const again = await run();
  assert.equal(again.status, 200);
  assert.match(again.body.message, /Nothing new/);
  assert.equal(await PaymentStatement.countDocuments(), 2);

  await makeOrder('Delivered');
  const more = await run({ payees: 'vendors' });
  assert.deepEqual([more.body.data.vendors, more.body.data.riders], [1, 0]);
  const [statement] = more.body.data.statements;
  assert.equal(statement.orders, 1);
  assert.match(statement.number, /-2$/);
  assert.equal(await Invoice.countDocuments(), 3);

  const partners = await run({ payees: 'riders' });
  assert.equal(partners.body.data.statements[0].gross, 35, 'the bonus is not paid a second time');
});

test('two admins pressing it together issue one statement', async () => {
  await makeOrder('Delivered');
  const before = await PaymentStatement.countDocuments();
  await Promise.all([run(), run()]);
  assert.equal(await PaymentStatement.countDocuments(), before + 2);
  const covered = (await PaymentStatement.find({ payeeType: 'vendor' })).flatMap((s) => s.orderIds.map(String));
  assert.equal(new Set(covered).size, covered.length);
});

test('the database itself refuses an order on a second statement', async () => {
  const [first] = await PaymentStatement.find({ payeeType: 'vendor' }).lean();
  const { _id, ...copy } = first;
  await assert.rejects(PaymentStatement.create({ ...copy, number: 'VPS-ANOTHER' }), { code: 11000 });
});
