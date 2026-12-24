/**
 * The 24 Dec client list, server side. In-memory database; nothing is sent.
 *
 *     node --test tests/client-list-2026-12-24.test.mjs
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-not-used-anywhere-else';
process.env.RAZORPAY_KEY_ID = 'rzp_test_not_a_real_key';
process.env.RAZORPAY_KEY_SECRET = 'not-a-real-secret';
process.env.GOOGLE_MAPS_API_KEY = 'not-a-real-key';
delete process.env.MONGODB_URI;

const { default: axios } = await import('axios');
const { default: express } = await import('express');
const { default: request } = await import('supertest');
const { default: mongoose } = await import('mongoose');
const { MongoMemoryServer } = await import('mongodb-memory-server');
const { signToken } = await import('../utils/jwt.js');
const { default: riderRoutes } = await import('../routes/riderRoutes.js');
const { default: referralRoutes } = await import('../routes/referralRoutes.js');
const { default: adminOrdersRoutes } = await import('../routes/admin/ordersRoutes.js');
const { getNotifications } = await import('../controllers/admin/adminNotificationController.js');
const { processWithdrawal } = await import('../controllers/admin/adminRiderWithdrawalController.js');
const { updateSettings } = await import('../controllers/admin/adminSettingsController.js');
const { createAddress, updateAddress } = await import('../controllers/user/savedAddressController.js');
const { createOrder } = await import('../controllers/user/orderController.js');
const { default: User } = await import('../models/User.js');
const { default: Restaurant } = await import('../models/Restaurant.js');
const { default: FoodItem } = await import('../models/FoodItem.js');
const { default: Order } = await import('../models/Order.js');
const { default: Notification } = await import('../models/Notification.js');
const { default: PaymentStatement } = await import('../models/PaymentStatement.js');
const { default: RiderEarning } = await import('../models/RiderEarning.js');
const { default: RiderWallet } = await import('../models/RiderWallet.js');
const { default: RiderWithdrawal } = await import('../models/RiderWithdrawal.js');
const { default: push } = await import('../services/pushNotificationService.js');
const { startRadiusDispatch, advanceRadiusDispatches } = await import('../services/radiusDispatchService.js');
const { riderStatementData, billingPeriod } = await import('../services/paymentStatementService.js');

push.sendToUser = async () => true;

/** What Google would answer; nothing leaves this process. */
let geocode;
axios.get = async (url) => {
  if (String(url).includes('/geocode/')) {
    return { data: { status: 'OK', results: [{ geometry: { location: { lat: 13.63, lng: 79.42 }, ...geocode.geometry }, partial_match: geocode.partial }] } };
  }
  throw new Error('no network in tests');
};

let admin; let customer; let rider; let shop; let dish; let mongo;
const actAs = (who) => (req, _res, next) => { req.user = who(); next(); };
const app = express();
app.use(express.json());
app.use('/api/rider', riderRoutes);
app.use('/api/referral', referralRoutes);
app.use('/admin/orders', actAs(() => admin), adminOrdersRoutes);
app.get('/admin/notifications', getNotifications);
app.patch('/admin/rider-withdrawals/:id/process', actAs(() => admin), processWithdrawal);
app.put('/admin/settings', actAs(() => admin), updateSettings);
app.post('/addresses', actAs(() => customer), createAddress);
app.put('/addresses/:id', actAs(() => customer), updateAddress);
app.post('/orders', actAs(() => customer), createOrder);

const SHOP = { latitude: 13.62, longitude: 79.41 };
const as = (who) => ({ Authorization: `Bearer ${signToken(String(who._id))}` });
const place = (extra = {}) =>
  Order.create({
    userId: customer._id, restaurantId: shop._id,
    items: [{ foodItemId: new mongoose.Types.ObjectId(), name: 'Dosa', quantity: 1, price: 100 }],
    subtotal: 100, deliveryFee: 40, total: 140, status: 'Waiting for Confirmation', paymentMethod: 'cod',
    deliveryAddress: { street: '1 Test Road', city: 'Tirupati', coordinates: { latitude: 13.63, longitude: 79.42 } },
    timeline: [{ status: 'Waiting for Confirmation', timestamp: new Date() }],
    ...extra,
  });
const runOut = async (order) => {
  await startRadiusDispatch(order._id);
  for (let i = 0; i < 5; i += 1) {
    const { dispatchExpiresAt } = await Order.findById(order._id);
    await advanceRadiusDispatches(new Date(dispatchExpiresAt.getTime() + 1));
  }
};

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('reditoe_24_dec_test'));
  await PaymentStatement.init();
  const person = (name, role, phone, extra = {}) => User.create({
    name, role, phone, email: `${name}@example.test`, password: 'not-used-anywhere-1A!',
    isVerified: true, status: 'active', ...extra,
  });
  admin = await person('admin', 'admin', '9100000001');
  customer = await person('customer', 'user', '9100000002', { codEnabled: true });
  const owner = await person('owner', 'vendor', '9100000003');
  rider = await person('rider', 'rider', '9100000004', {
    isOnline: true, currentLocation: { type: 'Point', coordinates: [79.41, 13.621] },
  });
  shop = await Restaurant.create({
    name: 'MK Fast Foods', owner: owner._id, phone: '9333333333', status: 'approved',
    isActive: true, isEnabled: true, isOpen: true, isApproved: true, deliveryRadius: 10,
    address: { street: 'Main', city: 'Tirupati', state: 'AP', zipCode: '517501', coordinates: SHOP },
  });
  dish = await FoodItem.create({
    name: 'Dosa', description: 'Crisp', price: 100, category: 'Mains', restaurantId: shop._id, isAvailable: true,
  });
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  geocode = { geometry: { location_type: 'APPROXIMATE' } };
  await Promise.all([Order, Notification, PaymentStatement, RiderEarning, RiderWallet, RiderWithdrawal].map((m) => m.deleteMany({})));
});

describe('nobody accepts within 5 km', () => {
  const waiting = async () => (await request(app).get('/admin/orders/needs-partner')).body.data.orders;

  test('the admin panel is alerted once, and only when the last minute has run out', async () => {
    const order = await place();
    await startRadiusDispatch(order._id);
    assert.equal((await waiting()).length, 0);
    assert.equal(await Notification.countDocuments(), 0);

    await Order.updateOne({ _id: order._id }, { $set: { 'radiusDispatch.state': null } });
    await runOut(order);
    const open = await waiting();
    assert.equal(open.length, 1);
    assert.equal(open[0].id, String(order._id));
    assert.equal(open[0].restaurantName, 'MK Fast Foods');

    await advanceRadiusDispatches(new Date(Date.now() + 3600_000));
    const alerts = (await request(app).get('/admin/notifications')).body.data.notifications;
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].recipient, 'ADMIN');
    assert.equal(alerts[0].orderId, String(order._id));
    assert.match(alerts[0].message, /assign one manually/);
  });

  test('assigning somebody clears it, and it stays out of the campaign list', async () => {
    const order = await place();
    await runOut(order);
    const done = await request(app).patch(`/admin/orders/${order._id}/assign-rider`).send({ riderId: String(rider._id) });
    assert.equal(done.status, 200, done.body.message);
    assert.equal((await waiting()).length, 0);
    const campaigns = await request(app).get('/admin/notifications?recipient=PEOPLE');
    assert.equal(campaigns.body.data.notifications.length, 0);
  });

  test('two servers finishing the same order raise one alert', async () => {
    const order = await place();
    await startRadiusDispatch(order._id);
    await Order.updateOne({ _id: order._id }, { $set: { 'radiusDispatch.round': 5 } });
    const at = new Date(Date.now() + 61_000);
    await Promise.all([advanceRadiusDispatches(at), advanceRadiusDispatches(at)]);
    assert.equal(await Notification.countDocuments(), 1);
  });

  test('an accepted order raises none', async () => {
    const order = await place();
    await startRadiusDispatch(order._id);
    assert.equal((await request(app).patch(`/api/rider/orders/${order._id}/accept`).set(as(rider))).status, 200);
    await advanceRadiusDispatches(new Date(Date.now() + 3600_000));
    assert.equal(await Notification.countDocuments(), 0);
  });
});

describe('where the rider is sent', () => {
  const typed = { label: 'Home', street: '4 Balaji Colony', city: 'Tirupati', state: 'AP', zipCode: '517502' };
  const dropFor = async (coordinates) => {
    const made = await request(app).post('/orders').send({
      restaurantId: String(shop._id), items: [{ foodItemId: String(dish._id), quantity: 2 }],
      deliveryAddress: { ...typed, coordinates }, paymentMethod: 'cod',
    });
    assert.ok([200, 201].includes(made.status), JSON.stringify(made.body).slice(0, 300));
    await Order.updateMany({}, { $set: { riderId: rider._id, riderAcceptance: 'accepted' } });
    const { body } = await request(app).get('/api/rider/orders').set(as(rider));
    return body.data.orders[0];
  };

  test('a pin put on the door reaches the rider to the last decimal, with the restaurant own pin', async () => {
    const pin = { latitude: 13.6312345, longitude: 79.4256789 };
    const saved = (await request(app).post('/addresses').send({ ...typed, coordinates: pin })).body.data.address;
    assert.ok(!saved.coordinates.approximate);
    const order = await dropFor(pin);
    assert.deepEqual(order.dropLocation, pin);
    assert.deepEqual(order.restaurantLocation, SHOP);
  });

  test('a point only looked up from the text is not given as the door', async () => {
    const saved = (await request(app).post('/addresses').send(typed)).body.data.address;
    assert.equal(saved.coordinates.approximate, true);
    const { latitude, longitude } = saved.coordinates;
    const order = await dropFor({ latitude, longitude });
    assert.equal(order.dropLocation, null);
    assert.equal(order.deliveryAddress.street, typed.street);

    // Putting the pin down later makes it exact.
    const pin = { latitude: 13.64, longitude: 79.43 };
    const fixed = (await request(app).put(`/addresses/${saved.id}`).send({ coordinates: pin })).body.data.address;
    assert.ok(!fixed.coordinates.approximate);
    assert.equal(fixed.coordinates.latitude, pin.latitude);
  });

  test('a match on the building itself counts as exact, a partial one does not', async () => {
    geocode = { geometry: { location_type: 'ROOFTOP' } };
    assert.equal((await request(app).post('/addresses').send(typed)).body.data.address.coordinates.approximate, false);
    geocode = { geometry: { location_type: 'ROOFTOP' }, partial: true };
    assert.equal((await request(app).post('/addresses').send(typed)).body.data.address.coordinates.approximate, true);
  });
});

test('the referral switch and all three amounts reach the apps as saved', async () => {
  const read = async () => (await request(app).get('/api/referral/config')).body.data;
  const save = (referralSettings) => request(app).put('/admin/settings').send({ referralSettings });
  await save({ enabled: true, userReferralAmount: 30, vendorReferralAmount: 200, deliveryReferralAmount: 75 });
  assert.deepEqual(await read(), {
    enabled: true, referrerAmount: 30, refereeAmount: 0, amounts: { user: 30, vendor: 200, delivery_partner: 75 },
  });
  await save({ enabled: false });
  const off = await read();
  assert.equal(off.enabled, false);
  assert.equal(off.amounts.vendor, 200, 'switching it off keeps the amounts');
});

test('paying a withdrawal puts the statement in that partner app, to view or download', async () => {
  const order = await place({ status: 'Delivered', riderId: rider._id });
  const other = new mongoose.Types.ObjectId();
  const earning = (riderId, orderId) =>
    RiderEarning.create({ riderId, orderId, restaurantId: shop._id, deliveryFee: 40, platformCommission: 4, netEarning: 36, totalEarning: 36 });
  await earning(rider._id, order._id);
  await earning(other, new mongoose.Types.ObjectId());
  await RiderWallet.create({ riderId: rider._id, balance: 0, totalEarnings: 36 });
  const withdrawal = await RiderWithdrawal.create({
    riderId: rider._id, amount: 36, status: 'approved',
    bankDetails: { accountHolderName: 'R', accountNumber: '000011112222', ifsc: 'TEST0000001', bankName: 'Test' },
  });

  const paid = await request(app).patch(`/admin/rider-withdrawals/${withdrawal._id}/process`).send({ transactionReference: 'UTR1' });
  assert.equal(paid.status, 200, paid.body.message);
  assert.equal(await PaymentStatement.countDocuments({ riderId: other }), 0, 'nobody else is billed');

  const { statements } = (await request(app).get('/api/rider/payment-statements').set(as(rider))).body.data;
  assert.equal(statements.length, 1);
  assert.equal(statements[0].documents[0].title, 'Payout invoice & earnings statement');

  const { url } = (await request(app).get(`/api/rider/payment-statements/${statements[0].id}/link?type=statement&part=1`).set(as(rider))).body.data;
  const path = new URL(url).pathname;
  const saved = await request(app).get(path);
  assert.match(saved.headers['content-type'], /application\/pdf/);
  assert.match(saved.headers['content-disposition'], /^attachment/);
  assert.match((await request(app).get(`${path}?view=1`)).headers['content-disposition'], /^inline/);

  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const { data } = await riderStatementData(rider._id, billingPeriod(day, day));
  assert.deepEqual([data.payout.status, data.payout.paid, data.payout.utr], ['Partly paid', 36, 'UTR1']);
});
