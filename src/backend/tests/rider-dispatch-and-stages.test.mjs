/**
 * Order requests in one-minute rounds, manual assignment, and the partner's
 * own steps. In-memory database; no push or SMS leaves this process.
 *
 *     node --test tests/rider-dispatch-and-stages.test.mjs
 */
import { test, before, after, beforeEach, describe } from 'node:test';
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
const { default: riderRoutes } = await import('../routes/riderRoutes.js');
const { default: vendorRoutes } = await import('../routes/vendorRoutes.js');
const { default: User } = await import('../models/User.js');
const { default: Restaurant } = await import('../models/Restaurant.js');
const { default: Order } = await import('../models/Order.js');
const { default: RiderEarning } = await import('../models/RiderEarning.js');
const { default: RiderWallet } = await import('../models/RiderWallet.js');
const { default: push } = await import('../services/pushNotificationService.js');
const { assignRiderToOrder } = await import('../controllers/admin/adminOrderController.js');
const { startRadiusDispatch, advanceRadiusDispatches } = await import('../services/radiusDispatchService.js');
const { redispatchStrandedOrders } = await import('../services/riderDispatchService.js');

const SHOP = { latitude: 26.91, longitude: 80.942 };
const DROP = { latitude: 26.93, longitude: 80.95 };
/** A point this many kilometres north of the restaurant. */
const north = (km) => [SHOP.longitude, SHOP.latitude + km / 111.195];

/** What would have reached each phone. */
let pushed = [];
push.sendToUser = async (userId, notification, data, options) => {
  pushed.push({ to: String(userId), notification, data, options });
  return true;
};
const requestsTo = (id) => pushed.filter((p) => p.to === String(id) && p.data.type === 'order_request');
const closedFor = (id) => pushed.filter((p) => p.to === String(id) && p.data.type === 'order_request_closed');

const app = express();
app.use(express.json());
app.use('/api/rider', riderRoutes);
app.use('/api/vendor', vendorRoutes);
app.patch('/admin/orders/:id/assign-rider', (req, _res, next) => { req.user = admin; next(); }, assignRiderToOrder);

let mongo; let admin; let customer; let owner; let shop;
let near; let middle; let far;
let phone = 9300000000;

const person = (name, role, extra = {}) =>
  User.create({
    name, role, email: `${name.toLowerCase()}@example.test`, phone: String((phone += 1)),
    password: 'not-used-anywhere-1A!', isVerified: true, status: 'active', ...extra,
  });
const rider = (name, km) =>
  person(name, 'rider', {
    isOnline: true, currentLocation: { type: 'Point', coordinates: north(km) },
  });
const as = (who) => ({ Authorization: `Bearer ${signToken(String(who._id))}` });
const step = (who, order, name) =>
  request(app).patch(`/api/rider/orders/${order._id}/${name}`).set(as(who));
const vendorTo = (order, status) =>
  request(app).patch(`/api/vendor/orders/${order._id}/status`).set(as(owner)).send({ status });
const offersFor = async (who) =>
  (await request(app).get('/api/rider/orders/available').set(as(who))).body.data.orders;

const place = (extra = {}) =>
  Order.create({
    userId: customer._id, restaurantId: shop._id,
    items: [{ foodItemId: new mongoose.Types.ObjectId(), name: 'Dosa', quantity: 1, price: 100 }],
    subtotal: 100, deliveryFee: 40, total: 140, distanceKmUsed: 2.4,
    status: 'Waiting for Confirmation', paymentMethod: 'cod',
    deliveryAddress: { street: '1 Test Road', city: 'Lucknow', coordinates: DROP },
    timeline: [{ status: 'Waiting for Confirmation', timestamp: new Date() }],
    ...extra,
  });

/** Runs the timer as it would be `n` minutes after the last round. */
const afterAMinute = async (order) => {
  const { dispatchExpiresAt } = await Order.findById(order._id);
  await advanceRadiusDispatches(new Date(dispatchExpiresAt.getTime() + 1));
  return Order.findById(order._id);
};

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('reditoe_dispatch_test'));
  admin = await person('Admin', 'admin');
  customer = await person('Customer', 'user');
  owner = await person('Owner', 'vendor');
  shop = await Restaurant.create({
    name: 'Punjabi Tadka', owner: owner._id, phone: '9333333333', status: 'approved', isActive: true,
    address: { street: 'Main', city: 'Lucknow', state: 'UP', zipCode: '226021', coordinates: SHOP },
  });
  near = await rider('Near', 0.5);
  middle = await rider('Middle', 2.5);
  far = await rider('Far', 8);
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  pushed = [];
  await Order.deleteMany({});
  await RiderEarning.deleteMany({});
  await RiderWallet.deleteMany({});
});

describe('one-minute rounds', () => {
  test('a new order goes only to partners within 1 km, with earning and pickup name', async () => {
    const order = await place();
    await startRadiusDispatch(order._id);
    assert.equal(requestsTo(near._id).length, 1);
    assert.equal(requestsTo(middle._id).length, 0);
    const sent = requestsTo(near._id)[0];
    assert.match(sent.notification.title, /₹36/); // 40 less the 10% commission
    assert.match(sent.notification.body, /Punjabi Tadka/);
    assert.match(sent.notification.body, /60 seconds/);
    const [offer] = await offersFor(near);
    assert.equal(offer.id, String(order._id));
    assert.equal(offer.riderEarning, 36);
    assert.ok(offer.timeLeftSeconds > 50 && offer.timeLeftSeconds <= 60);
    assert.deepEqual(offer.restaurantLocation, SHOP);
    assert.deepEqual(offer.dropLocation, DROP);
    assert.equal((await offersFor(middle)).length, 0);
  });

  test('it widens a kilometre a minute, asks everyone again, and stops at 5 km', async () => {
    const order = await place();
    await startRadiusDispatch(order._id);
    const radii = [];
    for (let i = 0; i < 4; i += 1) radii.push((await afterAMinute(order)).dispatchRadiusKmUsed);
    assert.deepEqual(radii, [2, 3, 4, 5]);
    assert.equal(requestsTo(near._id).length, 5);
    assert.equal(requestsTo(middle._id).length, 3, 'from the 3 km round on');
    assert.equal(requestsTo(far._id).length, 0, '8 km away is never asked');
    const ended = await afterAMinute(order);
    assert.equal(ended.radiusDispatch.state, 'done');
    assert.equal(ended.dispatchFailureReason, 'no_partner_within_5km');
    assert.equal((await offersFor(near)).length, 0);
  });

  test('a round lasts its full minute', async () => {
    const order = await place();
    await startRadiusDispatch(order._id);
    await advanceRadiusDispatches(new Date(Date.now() + 50_000));
    assert.equal((await Order.findById(order._id)).radiusDispatch.round, 1);
  });

  test('a partner who rejects is left out of every later round', async () => {
    const order = await place();
    await startRadiusDispatch(order._id);
    assert.equal((await step(near, order, 'reject')).status, 200);
    assert.equal((await offersFor(near)).length, 0);
    pushed = [];
    await afterAMinute(order);
    await afterAMinute(order);
    assert.equal(requestsTo(near._id).length, 0);
    assert.equal(requestsTo(middle._id).length, 1);
    assert.equal((await step(near, order, 'accept')).status, 409);
  });

  test('the first to accept has it, and it leaves everybody else', async () => {
    const order = await place();
    await startRadiusDispatch(order._id);
    await afterAMinute(order);
    await afterAMinute(order);
    const both = await Promise.all([step(near, order, 'accept'), step(middle, order, 'accept')]);
    assert.deepEqual(both.map((r) => r.status).sort(), [200, 409]);
    const loser = both[0].status === 409 ? near : middle;
    assert.equal((await offersFor(loser)).length, 0);
    assert.equal(closedFor(loser._id).length, 1);
    pushed = [];
    await advanceRadiusDispatches(new Date(Date.now() + 10 * 60_000));
    assert.equal(pushed.length, 0, 'no further rounds once accepted');
  });

  test('the timer starts an order nobody started, but not one hours old', async () => {
    const order = await place();
    const old = await place({ createdAt: new Date(Date.now() - 3 * 3600_000) });
    await advanceRadiusDispatches();
    assert.equal((await Order.findById(order._id)).radiusDispatch.round, 1);
    assert.equal((await Order.findById(old._id)).radiusDispatch.state, null);
  });

  test('two servers running the same minute send one round', async () => {
    const order = await place();
    await startRadiusDispatch(order._id);
    pushed = [];
    const at = new Date(Date.now() + 61_000);
    await Promise.all([advanceRadiusDispatches(at), advanceRadiusDispatches(at)]);
    assert.equal(requestsTo(near._id).length, 1);
    assert.equal((await Order.findById(order._id)).radiusDispatch.round, 2);
  });

  test('a cancelled order is offered to nobody', async () => {
    const order = await place();
    await startRadiusDispatch(order._id);
    assert.equal((await vendorTo(order, 'Cancelled')).status, 200);
    assert.equal((await offersFor(near)).length, 0);
    assert.equal(closedFor(near._id).length, 1);
    pushed = [];
    await advanceRadiusDispatches(new Date(Date.now() + 61_000));
    assert.equal(pushed.length, 0);
  });
});

describe('alongside the existing dispatch', () => {
  test('a partner who accepted while it cooked still has it when it is Ready', async () => {
    const order = await place();
    await startRadiusDispatch(order._id);
    assert.equal((await step(near, order, 'accept')).status, 200);
    assert.equal((await step(near, order, 'pickup-done')).status, 409, 'not cooked yet');
    for (const next of ['Order Confirmed', 'Processing', 'Ready']) {
      assert.equal((await vendorTo(order, next)).status, 200);
    }
    const ready = await Order.findById(order._id);
    assert.equal(String(ready.riderId), String(near._id));
    assert.equal(ready.dispatchState, 'assigned');
  });

  test('after 5 km fails, Ready falls back to the usual dispatch', async () => {
    const order = await place();
    await startRadiusDispatch(order._id);
    for (let i = 0; i < 5; i += 1) await afterAMinute(order);
    for (const next of ['Order Confirmed', 'Processing', 'Ready']) await vendorTo(order, next);
    const ready = await Order.findById(order._id);
    assert.equal(ready.dispatchState, 'pending');
    assert.ok(ready.candidateRiderIds.length > 0);
    assert.equal((await step(near, order, 'accept')).status, 200);
  });

  test('a Ready order still in its rounds is left to finish them', async () => {
    const order = await place();
    await startRadiusDispatch(order._id);
    for (const next of ['Order Confirmed', 'Processing', 'Ready']) await vendorTo(order, next);
    await redispatchStrandedOrders();
    const ready = await Order.findById(order._id);
    assert.equal(ready.dispatchRadiusKmUsed, 1);
    assert.equal(ready.radiusDispatch.state, 'running');
  });

  test('a restaurant with no location waits for the usual dispatch', async () => {
    const lost = await Restaurant.create({
      name: 'No Pin', owner: customer._id, phone: '9444444444', status: 'approved',
      address: { street: 'X', city: 'Lucknow', state: 'UP', zipCode: '226021' },
    });
    const order = await place({ restaurantId: lost._id });
    await startRadiusDispatch(order._id);
    const fresh = await Order.findById(order._id);
    assert.equal(fresh.dispatchFailureReason, 'restaurant_location_missing');
    assert.equal(pushed.length, 0);
  });
});

describe('assigned by the admin', () => {
  const assign = (order, who) =>
    request(app).patch(`/admin/orders/${order._id}/assign-rider`).send({ riderId: String(who._id) });
  const mine = async (who, order) =>
    (await request(app).get('/api/rider/orders').set(as(who))).body.data.orders.find(
      (o) => o.id === String(order._id)
    );

  test('it waits for the partner, then goes step by step with a time for each', async () => {
    const order = await place({ status: 'Ready' });
    assert.equal((await assign(order, middle)).status, 200);
    let now = await Order.findById(order._id);
    assert.equal(now.status, 'Ready');
    assert.equal((await mine(middle, order)).riderStage, 'assigned');
    assert.equal(requestsTo(middle._id).length, 1);

    for (const early of ['pickup-done', 'on-the-way', 'deliver']) {
      assert.equal((await step(middle, order, early)).status, 409, `${early} before accepting`);
    }
    assert.equal((await step(middle, order, 'accept')).status, 200);
    assert.equal((await mine(middle, order)).riderStage, 'accepted');

    assert.equal((await step(middle, order, 'on-the-way')).status, 409);
    assert.equal((await step(middle, order, 'deliver')).status, 409);
    assert.equal((await step(middle, order, 'pickup-done')).status, 200);
    assert.equal((await mine(middle, order)).riderStage, 'picked_up');

    const skipped = await step(middle, order, 'deliver');
    assert.equal(skipped.status, 409);
    assert.match(skipped.body.message, /On the Way/);
    assert.equal((await step(middle, order, 'on-the-way')).status, 200);
    assert.equal((await mine(middle, order)).riderStage, 'on_the_way');
    assert.equal((await Order.findById(order._id)).status, 'OnWay');

    const done = await step(middle, order, 'deliver');
    assert.equal(done.status, 200, JSON.stringify(done.body));
    now = await Order.findById(order._id);
    assert.equal(now.status, 'Delivered');
    const { assignedAt, acceptedAt, pickedUpAt, onTheWayAt, deliveredAt } = now.riderStages;
    const times = [assignedAt, acceptedAt, pickedUpAt, onTheWayAt, deliveredAt].map((t) => t.getTime());
    assert.deepEqual(times, [...times].sort((a, b) => a - b));
  });

  test('confirming delivery pays the partner once, however often it is pressed', async () => {
    const order = await place({ status: 'Ready' });
    await assign(order, near);
    for (const name of ['accept', 'pickup-done', 'on-the-way', 'deliver', 'deliver']) {
      assert.equal((await step(near, order, name)).status, 200, name);
    }
    const earnings = await RiderEarning.find({ orderId: order._id });
    assert.equal(earnings.length, 1);
    assert.equal(earnings[0].totalEarning, 36);
    assert.equal(earnings[0].distance, 2.4);
    assert.equal((await RiderWallet.findOne({ riderId: near._id })).balance, 36);
  });

  test('assigned before it is Ready, it stays assigned', async () => {
    const order = await place();
    await startRadiusDispatch(order._id);
    await assign(order, middle);
    assert.equal(closedFor(near._id).length, 1, 'the open request is withdrawn');
    for (const next of ['Order Confirmed', 'Processing', 'Ready']) await vendorTo(order, next);
    const ready = await Order.findById(order._id);
    assert.equal(String(ready.riderId), String(middle._id));
    assert.equal(ready.riderAcceptance, 'pending');
    const early = await request(app).post(`/api/vendor/orders/${order._id}/pickup-done`).set(as(owner));
    assert.equal(early.status, 409, 'the restaurant cannot hand it over before they accept');
  });

  test('refusing it sends it to somebody else', async () => {
    const order = await place();
    await assign(order, near);
    assert.equal((await step(near, order, 'reject')).status, 200);
    pushed = [];
    await advanceRadiusDispatches();
    for (let i = 0; i < 2; i += 1) await afterAMinute(order);
    assert.equal(requestsTo(near._id).length, 0);
    assert.equal(requestsTo(middle._id).length, 1);
  });

  test('moved after pickup, the new partner collects it again; same partner keeps their steps', async () => {
    const order = await place({ status: 'Ready' });
    await assign(order, near);
    for (const name of ['accept', 'pickup-done']) await step(near, order, name);
    await assign(order, near);
    assert.equal((await mine(near, order)).riderStage, 'picked_up');
    assert.equal((await step(near, order, 'reject')).status, 409, 'cannot reject food in hand');
    await assign(order, middle);
    const moved = await Order.findById(order._id);
    assert.equal(moved.status, 'Ready');
    assert.equal(moved.riderAcceptance, 'pending');
    assert.equal((await step(near, order, 'on-the-way')).status, 403);
  });

  test('an order already out for delivery before this change can be finished', async () => {
    const order = await place({ status: 'OnWay', riderId: near._id, assignedAt: new Date() });
    assert.equal((await mine(near, order)).riderStage, 'picked_up');
    assert.equal((await step(near, order, 'on-the-way')).status, 200);
    assert.equal((await step(near, order, 'deliver')).status, 200);
  });
});

describe('the message sent to the phone', () => {
  const data = { type: 'order_request', orderId: 'abc', earning: 36, assigned: false };
  const options = { interactive: true, channelId: 'order_requests', categoryId: 'order_request', tag: 't', ttlMs: 60_000 };
  const note = { title: '₹36', body: 'Pickup: X' };

  test('Android gets data only, so the app can draw Accept and Reject', () => {
    const m = push.buildMessage(['a'], note, data, options);
    assert.equal(m.notification, undefined);
    assert.equal(m.data.title, '₹36');
    assert.equal(m.data.categoryId, 'order_request');
    assert.equal(m.android.ttl, 60_000);
    assert.equal(JSON.parse(m.data.body).orderId, 'abc');
    assert.ok(Object.values(m.data).every((v) => typeof v === 'string'));
  });

  test('withdrawing a request is silent', () => {
    const m = push.buildMessage(['a'], null, { type: 'order_request_closed', orderId: 'abc' }, {});
    assert.equal(m.notification, undefined);
    assert.equal(m.data.title, undefined);
  });

  test('an ordinary one carries nothing FCM would refuse', () => {
    const m = push.buildMessage(['a'], note, { type: 'x' }, { channelId: 'orders' });
    assert.deepEqual(Object.keys(m.notification).sort(), ['body', 'title']);
  });
});
