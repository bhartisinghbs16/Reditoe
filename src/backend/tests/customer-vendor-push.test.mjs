/**
 * The alerts a customer and a restaurant get as an order moves, down to the
 * message handed to Firebase. Firebase itself is a stand-in: nothing is sent.
 *
 *     node --test tests/customer-vendor-push.test.mjs
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';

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
const { default: riderRoutes } = await import('../routes/riderRoutes.js');
const { default: vendorRoutes } = await import('../routes/vendorRoutes.js');
const { default: orderRoutes } = await import('../routes/orderRoutes.js');
const { cancelOrder, updateOrderStatus } = await import('../controllers/admin/adminOrderController.js');
const { default: User } = await import('../models/User.js');
const { default: Restaurant } = await import('../models/Restaurant.js');
const { default: Order } = await import('../models/Order.js');
const { default: UserNotification } = await import('../models/UserNotification.js');
const { default: push } = await import('../services/pushNotificationService.js');
const { default: notifications } = await import('../services/notificationService.js');

let sent = [];
let dead = new Set();
push.isInitialized = true;
push.admin = {
  messaging: () => ({
    sendEachForMulticast: async (message) => {
      sent.push(message);
      const responses = message.tokens.map((token) =>
        dead.has(token)
          ? { success: false, error: { code: 'messaging/registration-token-not-registered' } }
          : { success: true }
      );
      const failureCount = responses.filter((r) => !r.success).length;
      return { responses, failureCount, successCount: responses.length - failureCount };
    },
  }),
};

const app = express();
app.use(express.json());
app.use('/api/rider', riderRoutes);
app.use('/api/vendor', vendorRoutes);
app.use('/api/orders', orderRoutes);
const asAdmin = (req, _res, next) => { req.user = admin; next(); };
app.patch('/admin/orders/:id/status', asAdmin, updateOrderStatus);
app.post('/admin/orders/:id/cancel', asAdmin, cancelOrder);

let mongo; let admin; let customer; let owner; let rider; let shop;
let phone = 9400000000;
const person = (name, role) =>
  User.create({
    name, role, email: `${name.toLowerCase()}@example.test`, phone: String((phone += 1)),
    password: 'not-used-anywhere-1A!', isVerified: true, status: 'active',
    fcmTokens: [{ token: `${name}-phone`, deviceInfo: { platform: 'android' } }],
  });
const as = (who) => ({ Authorization: `Bearer ${signToken(String(who._id))}` });
const place = (extra = {}) =>
  Order.create({
    userId: customer._id, restaurantId: shop._id,
    items: [{ foodItemId: new mongoose.Types.ObjectId(), name: 'Dosa', quantity: 1, price: 100 }],
    subtotal: 100, deliveryFee: 40, total: 140, status: 'Waiting for Confirmation', paymentMethod: 'cod',
    deliveryAddress: { street: '1 Test Road', city: 'Lucknow', coordinates: { latitude: 26.93, longitude: 80.95 } },
    timeline: [{ status: 'Waiting for Confirmation', timestamp: new Date() }],
    ...extra,
  });

/** Alerts run behind the response; this waits for them to settle. */
const titlesFor = async (name) => {
  await sleep(250);
  return sent.filter((m) => m.tokens.includes(`${name}-phone`) && m.notification).map((m) => m.notification.title);
};
const ok = async (call) => {
  const res = await call;
  assert.ok(res.status < 300, `${res.status} ${JSON.stringify(res.body)}`);
};

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('reditoe_push_test'));
  admin = await person('Admin', 'admin');
  customer = await person('Customer', 'user');
  owner = await person('Owner', 'vendor');
  rider = await person('Rider', 'rider');
  shop = await Restaurant.create({
    name: 'Test Kitchen', owner: owner._id, status: 'approved', isActive: true,
    address: { street: '1 Test Street', city: 'Lucknow', coordinates: { latitude: 26.91, longitude: 80.942 } },
  });
});
after(async () => {
  await sleep(200);
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => { await sleep(100); sent = []; dead = new Set(); });

test('a new order rings the restaurant owner, readable by the app', async () => {
  const order = await place();
  await notifications.announceOrderStatus(order._id, 'order_placed');
  assert.deepEqual(await titlesFor('Owner'), ['New Order Received!']);
  assert.deepEqual(await titlesFor('Customer'), []);

  const [message] = sent;
  assert.equal(message.android.notification.channelId, 'orders');
  assert.ok(Object.values(message.data).every((value) => typeof value === 'string'));
  const read = JSON.parse(message.data.body);
  assert.equal(read.type, 'new_order');
  assert.equal(read.orderId, String(order._id));
  // And it is in the owner's list, not filed under the restaurant's id.
  assert.equal(await UserNotification.countDocuments({ userId: owner._id, userType: 'Vendor' }), 1);
});

test('the customer hears once about each real step, whoever makes it', async () => {
  const order = await place({ riderId: rider._id, riderAcceptance: 'accepted' });
  const vendorTo = (status) =>
    ok(request(app).patch(`/api/vendor/orders/${order._id}/status`).set(as(owner)).send({ status }));
  const step = (name) => ok(request(app).patch(`/api/rider/orders/${order._id}/${name}`).set(as(rider)));

  await vendorTo('Order Confirmed');
  assert.deepEqual(await titlesFor('Customer'), ['Order Accepted!']);
  await vendorTo('Processing');
  await vendorTo('Ready');
  assert.equal((await titlesFor('Customer')).length, 1, 'kitchen steps ring nobody');

  await step('pickup-done');
  await titlesFor('Customer');
  await step('on-the-way');
  await titlesFor('Customer');
  await step('deliver');
  await step('deliver'); // pressed twice
  assert.deepEqual(await titlesFor('Customer'), [
    'Order Accepted!', 'Order Picked Up!', 'Order On The Way!', 'Order Delivered!',
  ]);
  assert.deepEqual(await titlesFor('Owner'), []);
  const last = sent.filter((m) => m.tokens.includes('Customer-phone')).at(-1);
  assert.equal(last.android.notification.channelId, 'order-updates');
});

test('a cancellation tells the other side, not whoever cancelled', async () => {
  const byVendor = await place();
  await ok(request(app).patch(`/api/vendor/orders/${byVendor._id}/status`).set(as(owner)).send({ status: 'Cancelled' }));
  assert.deepEqual(await titlesFor('Customer'), ['Order Cancelled']);
  assert.deepEqual(await titlesFor('Owner'), []);

  sent = [];
  const byAdmin = await place();
  await ok(request(app).post(`/admin/orders/${byAdmin._id}/cancel`).send({ reason: 'Shop closed' }));
  assert.deepEqual(await titlesFor('Customer'), ['Order Cancelled']);
  assert.deepEqual(await titlesFor('Owner'), ['Order Cancelled']);
  assert.match(sent.find((m) => m.tokens.includes('Owner-phone')).notification.body, /by Reditoe/);

  sent = [];
  const byCustomer = await place();
  await notifications.announceOrderStatus(byCustomer._id, 'order_cancelled', { by: 'customer' });
  assert.deepEqual(await titlesFor('Customer'), []);
  assert.deepEqual(await titlesFor('Owner'), ['Order Cancelled']);
});

test('payments reach the customer, and a phone that is gone is forgotten', async () => {
  await User.updateOne(
    { _id: customer._id },
    { $push: { fcmTokens: { token: 'old-phone', deviceInfo: { platform: 'android' } } } }
  );
  dead = new Set(['old-phone']);
  await notifications.sendPaymentNotification(customer._id, 'wallet_topup', { amount: 100, transactionId: 't1' });
  assert.deepEqual(await titlesFor('Customer'), ['Wallet Top-up Successful!']);
  const left = (await User.findById(customer._id)).fcmTokens.map((t) => t.token);
  assert.deepEqual(left, ['Customer-phone']);
});

test('Firebase being down does not break anything, and the alert is still listed', async () => {
  const working = push.admin;
  push.admin = { messaging: () => ({ sendEachForMulticast: async () => { throw new Error('offline'); } }) };
  try {
    const listed = await UserNotification.countDocuments({ userId: customer._id });
    const result = await notifications.sendNotificationToUser(customer._id, { title: 'Hi', body: 'There' });
    assert.equal(result.pushed, false);
    assert.equal(await UserNotification.countDocuments({ userId: customer._id }), listed + 1);
  } finally {
    push.admin = working;
  }
});
