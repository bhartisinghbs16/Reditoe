/**
 * The rider's position, from the route the rider app posts it to, through to
 * the feed the customer's map reads. In-memory MongoDB only:
 *
 *     node --test tests/rider-live-location.test.mjs
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-not-used-anywhere-else';
process.env.RAZORPAY_KEY_ID = 'rzp_test_not_a_real_key';
process.env.RAZORPAY_KEY_SECRET = 'not-a-real-secret';
delete process.env.MONGODB_URI;
delete process.env.GOOGLE_MAPS_API_KEY;

const { default: mongoose } = await import('mongoose');
const { default: express } = await import('express');
const { default: request } = await import('supertest');
const { default: jwt } = await import('jsonwebtoken');
const { MongoMemoryServer } = await import('mongodb-memory-server');
const { default: liveTrackingRoutes } = await import('../routes/liveTracking.js');
const { default: orderRoutes } = await import('../routes/orderRoutes.js');
const { default: locationTrackingService } = await import('../services/locationTrackingService.js');
const { default: websocketService } = await import('../services/websocketService.js');
const { default: User } = await import('../models/User.js');
const { default: Restaurant } = await import('../models/Restaurant.js');
const { default: Order } = await import('../models/Order.js');

// server.js starts the socket server; here there is nobody to broadcast to.
websocketService.io = { to: () => ({ emit() {} }) };

const app = express();
app.use(express.json());
app.use('/tracking', liveTrackingRoutes);
app.use('/orders', orderRoutes);

const KITCHEN = { latitude: 13.6288, longitude: 79.4192 };
const HOME = { latitude: 13.64, longitude: 79.43 };
const FIRST = { latitude: 13.63, longitude: 79.42 };
const SECOND = { latitude: 13.634, longitude: 79.424 };

let mongo;
let customer;
let rider;
let order;

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('reditoe_live_location_test'));
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

const person = (name, phone, role) =>
  User.create({ name, phone, role, email: `${phone}@example.test`, password: 'not-used-anywhere-1A!' });

beforeEach(async () => {
  await Promise.all([User.deleteMany({}), Restaurant.deleteMany({}), Order.deleteMany({})]);
  locationTrackingService.activeTracking.clear();
  locationTrackingService.locationHistory.clear();
  customer = await person('Test Customer', '9876543210', 'user');
  rider = await person('Test Rider', '9876543211', 'rider');
  const restaurant = await Restaurant.create({
    name: 'Map Kitchen',
    status: 'approved',
    address: { coordinates: KITCHEN },
  });
  order = await Order.create({
    userId: customer._id,
    restaurantId: restaurant._id,
    riderId: rider._id,
    items: [{ foodItemId: new mongoose.Types.ObjectId(), quantity: 1, price: 200, name: 'Biryani' }],
    subtotal: 200,
    tax: 10,
    deliveryFee: 20,
    total: 230,
    status: 'OnWay',
    deliveryAddress: { street: '1 Test Street', city: 'Tirupati', coordinates: HOME },
  });
});

const as = (user) => `Bearer ${jwt.sign({ id: user._id, role: user.role }, process.env.JWT_SECRET)}`;
const send = (point, user = rider) =>
  request(app).post(`/tracking/location/${order._id}`).set('Authorization', as(user)).send(point);
const feed = async () => {
  const res = await request(app).get(`/orders/${order._id}/tracking`).set('Authorization', as(customer));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body.data;
};
const setOrder = (fields) => Order.updateOne({ _id: order._id }, { $set: fields });

test('what the rider app sends is what the customer map shows, and it moves', async () => {
  assert.equal((await feed()).riderLocation, null);
  assert.equal((await send(FIRST)).status, 200);
  assert.deepEqual((await feed()).riderLocation, FIRST);
  await send(SECOND);
  const data = await feed();
  assert.deepEqual(data.riderLocation, SECOND);
  assert.deepEqual(data.routeCoordinates, [FIRST, SECOND]);
  assert.deepEqual(data.restaurantLocation, KITCHEN);
  assert.deepEqual(data.deliveryLocation, HOME);
});

test('after a server restart the saved on-duty position is used', async () => {
  await User.updateOne(
    { _id: rider._id },
    { currentLocation: { type: 'Point', coordinates: [FIRST.longitude, FIRST.latitude] }, lastLocationAt: new Date() }
  );
  assert.deepEqual((await feed()).riderLocation, FIRST);
  await User.updateOne({ _id: rider._id }, { lastLocationAt: new Date(Date.now() - 2 * 3600_000) });
  assert.equal((await feed()).riderLocation, null, 'a stale position is not shown as live');
});

test('a delivered order keeps both ends and the rider name, not the rider position', async () => {
  assert.equal((await send(FIRST)).status, 200);
  await setOrder({ status: 'Delivered' });
  const data = await feed();
  assert.equal(data.riderLocation, null);
  assert.deepEqual(data.restaurantLocation, KITCHEN);
  assert.deepEqual(data.deliveryLocation, HOME);
  assert.equal(data.riderInfo.name, 'Test Rider');
});

test("a reassigned order does not show the previous rider's position", async () => {
  assert.equal((await send(FIRST)).status, 200);
  const other = await person('Other Rider', '9876543212', 'rider');
  await setOrder({ riderId: other._id });
  assert.equal((await feed()).riderLocation, null);
  assert.equal((await send(SECOND)).status, 403);
});
