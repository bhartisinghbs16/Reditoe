/**
 * What the vendor app check of 24 Dec found on the server. In-memory database.
 *
 *     node --test tests/vendor-app-check-2026-12-24.test.mjs
 */
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-not-used-anywhere-else';
process.env.RAZORPAY_KEY_ID = 'rzp_test_not_a_real_key';
process.env.RAZORPAY_KEY_SECRET = 'not-a-real-secret';
delete process.env.MONGODB_URI;

const { default: express } = await import('express');
const { default: request } = await import('supertest');
const { default: mongoose } = await import('mongoose');
const { default: xlsx } = await import('xlsx');
const { MongoMemoryServer } = await import('mongodb-memory-server');
const { signToken } = await import('../utils/jwt.js');
const { default: vendorRoutes } = await import('../routes/vendorRoutes.js');
const { default: storage } = await import('../services/cloudStorageService.js');
const { default: push } = await import('../services/pushNotificationService.js');
const { default: User } = await import('../models/User.js');
const { default: Restaurant } = await import('../models/Restaurant.js');
const { default: FoodItem } = await import('../models/FoodItem.js');
const { default: Order } = await import('../models/Order.js');
const { default: VendorSettlement } = await import('../models/VendorSettlement.js');
const { default: VendorWithdrawal } = await import('../models/VendorWithdrawal.js');

push.sendToUser = async () => true;
/** No file is written by these tests. */
storage.uploadFile = async (_file, options = {}) => ({
  provider: 'local',
  storagePath: 'test/file.png',
  publicUrl: `/uploads/test/${options.category ?? 'file'}.png`,
  secureUrl: '/uploads/test/file.png',
  filename: 'file.png',
});

/** No payout leaves this process: the request then stays pending, as it does when the bank transfer fails. */
globalThis.fetch = async () => { throw new Error('no network in tests'); };

const app = express();
app.use(express.json());
app.use('/api/vendor', vendorRoutes);

let mongo; let vendor; let shop; let rider; let customer; let dish;
const auth = () => ({ Authorization: `Bearer ${signToken(String(vendor._id))}` });
const call = (method, path) => request(app)[method](`/api/vendor${path}`).set(auth());

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  const person = (name, role, phone, extra = {}) =>
    User.create({ name, role, phone, email: `${role}@example.test`, password: 'Not-used-1!', isVerified: true, status: 'active', ...extra });
  vendor = await person('Vendor', 'vendor', '9100000003', {
    bankDetails: { accountHolderName: 'Test Holder', bankName: 'Test Bank', accountNumber: '000011112222', ifsc: 'TEST0000001' },
  });
  rider = await person('Rider', 'rider', '9100000004', { vehicleName: 'Test Bike', vehicleNumber: 'AP03BX0001' });
  customer = await person('Customer', 'user', '9100000002');
  shop = await Restaurant.create({
    name: 'Shop', owner: vendor._id, phone: '9333333333', status: 'approved', isActive: true, isEnabled: true, isApproved: true, isOpen: true,
    deliveryRadius: 12, categories: ['South Indian', 'Biryani'],
    address: { street: 'Main Road', city: 'Tirupati', state: 'AP', zipCode: '517501', coordinates: { latitude: 13.62, longitude: 79.41 } },
  });
  dish = await FoodItem.create({
    name: 'Dosa', price: 80, description: 'Crisp', category: 'Breakfast', image: '/uploads/dosa.png', preparationTime: 15, restaurantId: shop._id, isAvailable: true,
  });
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });

test('the restaurant record carries what the app shows, and only the end of the account number', async () => {
  const res = await call('get', '/restaurant');
  assert.equal(res.status, 200, res.text);
  const record = res.body.data?.restaurant ?? res.body.restaurant ?? res.body.data;
  assert.equal(record.deliveryRadius, 12);
  assert.deepEqual([record.cuisine].flat(), ['South Indian', 'Biryani']);
  assert.ok(res.text.includes('Test Holder'));
  assert.ok(res.text.includes('2222'));
  assert.ok(!res.text.includes('000011112222'));
});

test('an order shows its rider, coupon and tip', async () => {
  await Order.create({
    userId: customer._id, restaurantId: shop._id, riderId: rider._id, riderAcceptance: 'accepted',
    items: [{ foodItemId: dish._id, name: 'Dosa', quantity: 1, price: 80 }],
    subtotal: 80, deliveryFee: 20, total: 95, tip: 5, discount: 10, couponCode: 'SAVE10', status: 'Ready', paymentMethod: 'cod',
    deliveryAddress: { street: '1 Test Road', city: 'Tirupati', state: 'AP', zipCode: '517501' },
    timeline: [{ status: 'Waiting for Confirmation', timestamp: new Date() }],
  });
  const res = await call('get', '/orders');
  assert.equal(res.status, 200, res.text);
  const [order] = res.body.data?.orders ?? res.body.orders;
  assert.equal(order.rider.name, 'Rider');
  assert.equal(order.couponCode, 'SAVE10');
  assert.equal(order.discount, 10);
  assert.equal(order.tip, 5);
  assert.equal(order.timeline.length, 1);
});

test('tags and spice level are kept, and an empty image takes the photo off', async () => {
  const added = await call('post', '/menu').send({ name: 'Curry', price: 120, category: 'Mains', image: '/uploads/a.png', tags: ['Bestseller'], spiceLevel: 'Spicy' });
  assert.ok(added.status < 300, added.text);
  let curry = await FoodItem.findOne({ name: 'Curry' });
  assert.deepEqual([...curry.tags], ['Bestseller']);
  assert.equal(curry.spiceLevel, 'Spicy');

  const edited = await call('patch', `/menu/${curry._id}`).send({ image: '', tags: [], spiceLevel: '' });
  assert.equal(edited.status, 200, edited.text);
  curry = await FoodItem.findById(curry._id);
  assert.equal(curry.image || '', '');
  assert.equal(curry.tags.length, 0);
  assert.equal(curry.spiceLevel || '', '');
  assert.equal(curry.price, 120);
});

describe('importing a menu sheet', () => {
  const send = (rows) => {
    const book = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(book, xlsx.utils.json_to_sheet(rows), 'Menu');
    return call('post', '/menu/import').attach('file', xlsx.write(book, { type: 'buffer', bookType: 'xlsx' }), 'menu.xlsx');
  };

  test('a sheet of new prices leaves the rest of a dish alone', async () => {
    const res = await send([{ name: 'Dosa', price: 85 }, { name: 'Vada', price: 40 }]);
    assert.equal(res.status, 200, res.text);
    assert.equal(res.body.data.created, 1);
    assert.equal(res.body.data.updated, 1);
    const after = await FoodItem.findById(dish._id);
    assert.equal(after.price, 85);
    assert.equal(after.image, '/uploads/dosa.png');
    assert.equal(after.category, 'Breakfast');
    assert.equal(after.description, 'Crisp');
    assert.equal(after.preparationTime, 15);
  });

  test('a column that is there does change the dish', async () => {
    await send([{ name: 'Dosa', price: 85, category: 'Specials', inStock: 'no' }]);
    const after = await FoodItem.findById(dish._id);
    assert.equal(after.category, 'Specials');
    assert.equal(after.isAvailable, false);
  });

  test('wrong rows are named and nothing is changed', async () => {
    const res = await send([{ name: 'Idli', price: 30 }, { name: '', price: 'abc' }]);
    assert.equal(res.status, 400);
    assert.equal(res.body.data.rejected[0].row, 3);
    assert.equal(await FoodItem.countDocuments({ name: 'Idli' }), 0);
  });
});

test('a document sent from the app is on record, waiting to be checked', async () => {
  const res = await call('post', '/kyc/upload').field('documentType', 'fssai')
    .attach('document', Buffer.from('89504e470d0a1a0a', 'hex'), { filename: 'fssai.png', contentType: 'image/png' });
  assert.equal(res.status, 201, res.text);
  const list = await call('get', '/documents');
  assert.equal(list.status, 200, list.text);
  const { documents, required } = list.body.data ?? list.body;
  assert.equal(documents.find((doc) => doc.type === 'fssai').status, 'pending');
  assert.equal(required.find((doc) => doc.key === 'fssai').uploaded, true);
});

test('a payout is never more than what is available', async () => {
  await VendorSettlement.collection.insertOne({ vendorId: vendor._id, restaurantId: shop._id, settlementId: 'T1', status: 'approved', summary: { finalAmount: 1000 } });
  const ask = (amount) => call('post', '/withdrawals').send({ amount });
  const over = await ask(1500);
  assert.equal(over.status, 400, over.text);
  const first = await ask(800);
  assert.ok(first.status < 300, first.text);
  const again = await ask(800);
  assert.equal(again.status, 400, again.text);
  assert.equal(await VendorWithdrawal.countDocuments({ vendorId: vendor._id }), 1);
});
