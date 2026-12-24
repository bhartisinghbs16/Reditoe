/**
 * The customer app check of 24 Dec 2026, server side: what happens to the money
 * when a payment is given up, what an extra costs, and searching for symbols.
 * In-memory database; nothing is sent, and Razorpay is stood in for.
 *
 *     node --test tests/customer-app-check-2026-12-24.test.mjs
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-not-used-anywhere-else';
process.env.RAZORPAY_KEY_ID = 'rzp_test_not_a_real_key';
process.env.RAZORPAY_KEY_SECRET = 'not-a-real-secret';
delete process.env.MONGODB_URI;
delete process.env.GOOGLE_MAPS_API_KEY;

/** What Razorpay says was paid; an Error stands for no answer. */
let payments = [];
const RazorpayApi = createRequire(import.meta.url)('razorpay/dist/api.js');
(RazorpayApi.default ?? RazorpayApi).prototype.get = async () => {
  if (payments instanceof Error) throw payments;
  return { items: payments };
};

const { default: express } = await import('express');
const { default: request } = await import('supertest');
const { default: mongoose } = await import('mongoose');
const { MongoMemoryServer } = await import('mongodb-memory-server');
const { createOrder, abandonPendingOrder } = await import('../controllers/user/orderController.js');
const { search, getSearchSuggestions } = await import('../controllers/user/searchController.js');
const { default: User } = await import('../models/User.js');
const { default: Restaurant } = await import('../models/Restaurant.js');
const { default: FoodItem } = await import('../models/FoodItem.js');
const { default: Order } = await import('../models/Order.js');
const { default: Coupon } = await import('../models/Coupon.js');
const { default: Wallet } = await import('../models/Wallet.js');
const { default: WalletTransaction } = await import('../models/WalletTransaction.js');
const { default: push } = await import('../services/pushNotificationService.js');
push.sendToUser = async () => true;

let mongo; let customer; let shop; let dish;
const app = express();
app.use(express.json());
const asCustomer = (req, _res, next) => { req.user = customer; next(); };
app.post('/orders', asCustomer, createOrder);
app.post('/orders/:orderId/abandon', asCustomer, abandonPendingOrder);
app.get('/search', search);
app.get('/suggestions', getSearchSuggestions);

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('reditoe_customer_check'));
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  payments = [];
  await Promise.all([User, Restaurant, FoodItem, Order, Coupon, Wallet, WalletTransaction].map((m) => m.deleteMany({})));
  customer = await User.create({
    name: 'Customer', role: 'user', phone: '9100000002', email: 'c@example.test',
    password: 'not-used-anywhere-1A!', isVerified: true, status: 'active', codEnabled: true, walletBalance: 50,
  });
  const owner = await User.create({
    name: 'Owner', role: 'vendor', phone: '9100000003', email: 'o@example.test',
    password: 'not-used-anywhere-1A!', isVerified: true, status: 'active',
  });
  shop = await Restaurant.create({
    name: 'MK Fast Foods', owner: owner._id, phone: '9333333333', status: 'approved',
    isActive: true, isEnabled: true, isOpen: true, isApproved: true, deliveryRadius: 10,
    address: { street: 'Main', city: 'Tirupati', state: 'AP', zipCode: '517501', coordinates: { latitude: 13.62, longitude: 79.41 } },
  });
  dish = await FoodItem.create({
    name: 'Dosa', description: 'Crisp', price: 200, category: 'Mains', restaurantId: shop._id,
    isAvailable: true, addons: [{ name: 'Extra ghee', price: 30 }],
  });
  await Wallet.create({ userId: customer._id, balance: 50 });
});

const place = (extra = {}, item = {}) => request(app).post('/orders').send({
  restaurantId: String(shop._id),
  items: [{ foodItemId: String(dish._id), quantity: 1, ...item }],
  deliveryAddress: { street: '1 Test Road', city: 'Tirupati', state: 'AP', zipCode: '517501', coordinates: { latitude: 13.63, longitude: 79.42 } },
  paymentMethod: 'razorpay',
  ...extra,
});
const balance = async () => (await Wallet.findOne({ userId: customer._id })).balance;
const placed = async (extra, item) => {
  const res = await place(extra, item);
  assert.ok([200, 201].includes(res.status), JSON.stringify(res.body).slice(0, 300));
  return Order.findOne({ userId: customer._id });
};

test('giving up a payment returns the Reditoe Money and the coupon', async () => {
  const day = 86_400_000;
  await Coupon.create({
    code: 'SAVE20', name: 'Save', type: 'flat', discountValue: 20, createdBy: customer._id,
    startDate: new Date(Date.now() - day), endDate: new Date(Date.now() + day),
  });
  const order = await placed({ useWallet: true, couponCode: 'SAVE20' });
  assert.equal(order.status, 'Payment Pending');
  assert.equal(order.walletUsed, 50);
  assert.equal(await balance(), 0);
  const [row] = await WalletTransaction.find();
  assert.equal(row.type, 'debit');
  assert.equal(row.amount, 50);
  assert.equal((await Coupon.findOne()).usedCount, 1);

  const res = await request(app).post(`/orders/${order._id}/abandon`);
  assert.equal(res.status, 200);
  assert.equal(await balance(), 50);
  assert.equal((await User.findById(customer._id)).walletBalance, 50);
  assert.equal(await Order.countDocuments(), 0);
  assert.equal(await WalletTransaction.countDocuments(), 0);
  assert.equal((await Coupon.findOne()).usedCount, 0);
});

test('two withdrawals at once return the money once', async () => {
  const order = await placed({ useWallet: true });
  const both = await Promise.all([1, 2].map(() => request(app).post(`/orders/${order._id}/abandon`)));
  assert.equal(both.filter((r) => r.status === 200).length, 1);
  assert.equal(await balance(), 50);
});

test('a payment the bank did take places the order instead of withdrawing it', async () => {
  const order = await placed();
  await Order.updateOne({ _id: order._id }, { $set: { razorpayOrderId: 'order_test_1' } });
  payments = [{ id: 'pay_failed', status: 'failed' }, { id: 'pay_test_1', status: 'captured' }];
  const res = await request(app).post(`/orders/${order._id}/abandon`);
  assert.equal(res.body.data?.paid, true, JSON.stringify(res.body));
  const now = await Order.findById(order._id);
  assert.equal(now.paymentStatus, 'paid');
  assert.notEqual(now.status, 'Payment Pending');
});

test('Razorpay not answering leaves the withdrawal working as before', async () => {
  const order = await placed();
  await Order.updateOne({ _id: order._id }, { $set: { razorpayOrderId: 'order_test_1' } });
  payments = new Error('no answer');
  assert.equal((await request(app).post(`/orders/${order._id}/abandon`)).status, 200);
  assert.equal(await Order.countDocuments(), 0);
});

test('an extra costs what the menu says, whatever the request says', async () => {
  const order = await placed({ paymentMethod: 'cod' }, { selectedAddons: [{ name: 'Extra ghee', price: -150 }] });
  assert.equal(order.subtotal, 230);
  assert.equal(order.items[0].selectedAddons[0].price, 30);
  const refused = await place({ paymentMethod: 'cod' }, { selectedAddons: [{ name: 'Gold leaf', price: 1 }] });
  assert.equal(refused.status, 400);
  assert.match(refused.body.message, /no longer available/);
});

test('searching for a bracket is a search, not a server error', async () => {
  for (const q of ['(', '[a', '*', 'mk']) {
    assert.equal((await request(app).get('/search').query({ q, query: q })).status, 200, q);
    assert.equal((await request(app).get('/suggestions').query({ q, query: q })).status, 200, q);
  }
});
