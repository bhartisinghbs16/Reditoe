/**
 * A customer cancelling their own order: allowed until the restaurant accepts,
 * and the money goes back once however many times the button is pressed.
 * In-memory database; nothing is sent and no gateway is called.
 *
 *     node --test tests/customer-cancel-order.test.mjs
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-not-used-anywhere-else';
process.env.RAZORPAY_KEY_ID = 'rzp_test_not_a_real_key';
process.env.RAZORPAY_KEY_SECRET = 'not-a-real-secret';
delete process.env.MONGODB_URI;
delete process.env.GOOGLE_MAPS_API_KEY;

const { default: express } = await import('express');
const { default: request } = await import('supertest');
const { default: mongoose } = await import('mongoose');
const { MongoMemoryServer } = await import('mongodb-memory-server');
const { createOrder, cancelOrder } = await import('../controllers/user/orderController.js');
const { updateOrderStatus } = await import('../controllers/vendorController.js');
const { default: User } = await import('../models/User.js');
const { default: Restaurant } = await import('../models/Restaurant.js');
const { default: FoodItem } = await import('../models/FoodItem.js');
const { default: Order } = await import('../models/Order.js');
const { default: Refund } = await import('../models/Refund.js');
const { default: Wallet } = await import('../models/Wallet.js');
const { default: WalletTransaction } = await import('../models/WalletTransaction.js');
const { default: push } = await import('../services/pushNotificationService.js');
push.sendToUser = async () => true;

let mongo; let customer; let owner; let shop; let dish; let caller;
const app = express();
app.use(express.json());
const asCaller = (req, _res, next) => { req.user = caller; next(); };
app.post('/orders', asCaller, createOrder);
app.patch('/orders/:orderId/status', asCaller, cancelOrder);
app.patch('/vendor/orders/:orderId/status', (req, _res, next) => {
  req.user = owner;
  req.restaurant = shop;
  req.restaurantId = shop._id;
  next();
}, updateOrderStatus);

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('reditoe_customer_cancel'));
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  await Promise.all(
    [User, Restaurant, FoodItem, Order, Refund, Wallet, WalletTransaction].map((m) => m.deleteMany({}))
  );
  const person = (name, role, phone, extra = {}) => User.create({
    name, role, phone, email: `${phone}@example.test`, password: 'not-used-anywhere-1A!',
    isVerified: true, status: 'active', ...extra,
  });
  customer = await person('Customer', 'user', '9100000002', { codEnabled: true, walletBalance: 50 });
  owner = await person('Owner', 'vendor', '9100000003');
  caller = customer;
  shop = await Restaurant.create({
    name: 'MK Fast Foods', owner: owner._id, phone: '9333333333', status: 'approved',
    isActive: true, isEnabled: true, isOpen: true, isApproved: true, deliveryRadius: 10,
    address: { street: 'Main', city: 'Tirupati', state: 'AP', zipCode: '517501', coordinates: { latitude: 13.62, longitude: 79.41 } },
  });
  dish = await FoodItem.create({
    name: 'Dosa', description: 'Crisp', price: 200, category: 'Mains', restaurantId: shop._id, isAvailable: true,
  });
  await Wallet.create({ userId: customer._id, balance: 50 });
});

const placed = async (extra = {}) => {
  const res = await request(app).post('/orders').send({
    restaurantId: String(shop._id),
    items: [{ foodItemId: String(dish._id), quantity: 1 }],
    deliveryAddress: { street: '1 Test Road', city: 'Tirupati', state: 'AP', zipCode: '517501', coordinates: { latitude: 13.63, longitude: 79.42 } },
    paymentMethod: 'cod',
    ...extra,
  });
  assert.ok([200, 201].includes(res.status), JSON.stringify(res.body).slice(0, 300));
  return Order.findOne({ userId: customer._id });
};
const cancel = (order, reason = 'Changed my mind') =>
  request(app).patch(`/orders/${order._id}/status`).send({ reason });
const balance = async () => (await Wallet.findOne({ userId: customer._id })).balance;

/** Runs `meanwhile` after the order has been read and before it is changed. */
const inBetween = async (meanwhile, run) => {
  const original = Order.findOneAndUpdate;
  Order.findOneAndUpdate = async function patched(...args) {
    Order.findOneAndUpdate = original;
    await meanwhile();
    return original.apply(Order, args);
  };
  try {
    return await run();
  } finally {
    Order.findOneAndUpdate = original;
  }
};

test('a waiting order is cancelled and keeps the reason', async () => {
  const order = await placed();
  assert.equal(order.status, 'Waiting for Confirmation');
  const res = await cancel(order, 'Wrong delivery address');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const now = await Order.findById(order._id);
  assert.equal(now.status, 'Cancelled');
  assert.equal(now.cancellationReason, 'Wrong delivery address');
  assert.equal(String(now.cancelledBy), String(customer._id));
  assert.equal(await Refund.countDocuments(), 0);
});

test('once the restaurant has accepted it is refused, in words a customer can read', async () => {
  const order = await placed({ useWallet: true });
  for (const status of ['Order Confirmed', 'Processing', 'Ready', 'OnWay', 'Delivered']) {
    await Order.updateOne({ _id: order._id }, { $set: { status } });
    const res = await cancel(order);
    assert.equal(res.status, 400, status);
    assert.match(res.body.message, status === 'Delivered' ? /already finished/ : /already accepted/);
    assert.equal((await Order.findById(order._id)).status, status);
  }
  assert.equal(await balance(), 0);
});

test('the restaurant accepting in the same moment wins', async () => {
  const order = await placed({ useWallet: true });
  const res = await inBetween(
    () => Order.updateOne({ _id: order._id }, { $set: { status: 'Order Confirmed' } }),
    () => cancel(order)
  );
  assert.equal(res.status, 409, JSON.stringify(res.body));
  assert.match(res.body.message, /already accepted/);
  assert.equal((await Order.findById(order._id)).status, 'Order Confirmed');
  assert.equal(await balance(), 0);
});

test('an accept that arrives just after a cancellation does not bring the order back', async () => {
  const order = await placed({ useWallet: true });
  const accept = () =>
    request(app).patch(`/vendor/orders/${order._id}/status`).send({ status: 'Order Confirmed' });

  // The customer cancels after the restaurant's request has read the order.
  const original = Order.prototype.save;
  let cancelled;
  Order.prototype.save = async function patched(...args) {
    Order.prototype.save = original;
    cancelled = await cancel(order);
    return original.apply(this, args);
  };
  let res;
  try {
    res = await accept();
  } finally {
    Order.prototype.save = original;
  }
  assert.equal(cancelled.status, 200);
  assert.equal(res.status, 409, JSON.stringify(res.body));
  assert.match(res.body.message, /customer has just cancelled/);
  assert.equal((await Order.findById(order._id)).status, 'Cancelled');
  assert.equal(await balance(), 50);

  // An ordinary accept still goes through.
  await Order.deleteMany({});
  const next = await placed();
  const ok = await request(app).patch(`/vendor/orders/${next._id}/status`).send({ status: 'Order Confirmed' });
  assert.equal(ok.status, 200, JSON.stringify(ok.body).slice(0, 300));
  assert.equal((await Order.findById(next._id)).status, 'Order Confirmed');
});

test('a payment landing in the same moment is not written over', async () => {
  const order = await placed();
  await Order.updateOne({ _id: order._id }, { $set: { status: 'Payment Pending' } });
  const res = await inBetween(
    () => Order.updateOne({ _id: order._id }, { $set: { status: 'Waiting for Confirmation', paymentStatus: 'paid' } }),
    () => cancel(order)
  );
  assert.equal(res.status, 409);
  assert.match(res.body.message, /try again/);
  assert.equal((await Order.findById(order._id)).paymentStatus, 'paid');
  assert.equal((await cancel(order)).status, 200);
  assert.equal(await Refund.countDocuments(), 1);
});

test("somebody else's order is refused", async () => {
  const order = await placed();
  caller = await User.create({
    name: 'Stranger', role: 'user', phone: '9100000009', email: 's@example.test',
    password: 'not-used-anywhere-1A!', isVerified: true, status: 'active',
  });
  assert.equal((await cancel(order)).status, 403);
  assert.equal((await Order.findById(order._id)).status, 'Waiting for Confirmation');
});

test('pressed twice at once, the wallet money comes back once', async () => {
  const order = await placed({ useWallet: true });
  assert.equal(order.walletUsed, 50);
  assert.equal(await balance(), 0);
  const both = await Promise.all([cancel(order), cancel(order)]);
  assert.equal(both.filter((r) => r.status === 200).length, 1, both.map((r) => r.status).join());
  assert.equal(await balance(), 50);
  assert.equal(await WalletTransaction.countDocuments({ type: 'credit' }), 1);
  const now = await Order.findById(order._id);
  assert.equal(now.timeline.filter((t) => t.status === 'Cancelled').length, 1);
});

test('a second cancel arriving mid-way changes nothing and returns nothing', async () => {
  const order = await placed({ useWallet: true });
  let first;
  const second = await inBetween(
    async () => { first = await cancel(order); },
    () => cancel(order)
  );
  assert.equal(first.status, 200);
  assert.equal(second.status, 409);
  assert.match(second.body.message, /already cancelled/);
  assert.equal(await balance(), 50);
  assert.equal(await WalletTransaction.countDocuments({ type: 'credit' }), 1);
});

test('a paid order raises one refund, for what was paid', async () => {
  const order = await placed();
  await Order.updateOne({ _id: order._id }, { $set: { paymentStatus: 'paid', paymentMethod: 'razorpay' } });
  const both = await Promise.all([cancel(order), cancel(order)]);
  assert.equal(both.filter((r) => r.status === 200).length, 1);
  const refunds = await Refund.find({ orderId: order._id });
  assert.equal(refunds.length, 1);
  assert.equal(refunds[0].refundStatus, 'pending');
  assert.equal(refunds[0].refundAmount, order.total);
  assert.equal((await Order.findById(order._id)).paymentStatus, 'paid');
});
