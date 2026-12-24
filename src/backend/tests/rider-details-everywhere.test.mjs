/**
 * Who is bringing the order, as the restaurant, the customer and the admin
 * each see it, at every step from placed to delivered.
 *
 *     node --test tests/rider-details-everywhere.test.mjs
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
const { signToken } = await import('../utils/jwt.js');
const { signPrivateUrlsInResponses } = await import('../utils/privateFiles.js');
const { default: riderRoutes } = await import('../routes/riderRoutes.js');
const { default: vendorRoutes } = await import('../routes/vendorRoutes.js');
const { default: orderRoutes } = await import('../routes/orderRoutes.js');
const { assignRiderToOrder, getOrderById } = await import('../controllers/admin/adminOrderController.js');
const { default: User } = await import('../models/User.js');
const { default: Restaurant } = await import('../models/Restaurant.js');
const { default: Order } = await import('../models/Order.js');
const { default: push } = await import('../services/pushNotificationService.js');
push.sendToUser = async () => true;

let mongo; let admin; let customer; let owner; let shop; let ravi; let kiran;
const app = express();
app.use(express.json());
app.use(signPrivateUrlsInResponses);
app.use('/api/rider', riderRoutes);
app.use('/api/vendor', vendorRoutes);
app.use('/api/orders', orderRoutes);
const asAdmin = (req, _res, next) => { req.user = admin; next(); };
app.patch('/admin/orders/:id/assign-rider', asAdmin, assignRiderToOrder);
app.get('/admin/orders/:id', asAdmin, getOrderById);

const as = (who) => ({ Authorization: `Bearer ${signToken(String(who._id))}` });
const ok = async (call) => {
  const res = await call;
  assert.ok(res.status < 300, `${res.status} ${res.text}`);
  return res;
};
const vendorTo = (order, status) =>
  ok(request(app).patch(`/api/vendor/orders/${order._id}/status`).set(as(owner)).send({ status }));
const riderStep = (who, order, step) =>
  ok(request(app).patch(`/api/rider/orders/${order._id}/${step}`).set(as(who)));
const assign = (order, who) =>
  ok(request(app).patch(`/admin/orders/${order._id}/assign-rider`).send({ riderId: String(who._id) }));

/** The same order on the restaurant's and the customer's screens. */
const screens = async (order) => {
  const [vendor, tracking, mine] = await Promise.all([
    ok(request(app).get('/api/vendor/orders').set(as(owner))),
    ok(request(app).get(`/api/orders/${order._id}/tracking`).set(as(customer))),
    ok(request(app).get('/api/orders/my-orders').set(as(customer))),
  ]);
  const find = (list) => list.find((o) => String(o.id) === String(order._id));
  const list = mine.body.data.orders ?? mine.body.data;
  return {
    status: find(vendor.body.data.orders).status,
    restaurant: find(vendor.body.data.orders).rider,
    tracking: tracking.body.data.riderInfo,
    position: tracking.body.data.riderLocation,
    myOrders: find(list).rider,
    raw: vendor.text + tracking.text + mine.text,
  };
};
const everywhere = async (order, name, status) => {
  const seen = await screens(order);
  assert.equal(seen.status, status);
  for (const place of ['restaurant', 'tracking', 'myOrders']) {
    assert.equal(seen[place]?.name ?? null, name, `${place} at ${status}`);
  }
  return seen;
};

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('reditoe_rider_details_test'));
  let phone = 9500000000;
  const person = (name, role, extra = {}) =>
    User.create({
      name, role, email: `${name.toLowerCase()}@example.test`, phone: String((phone += 1)),
      password: 'not-used-anywhere-1A!', isVerified: true, status: 'active', ...extra,
    });
  admin = await person('Admin', 'admin');
  customer = await person('Customer', 'user');
  owner = await person('Owner', 'vendor');
  ravi = await person('Ravi', 'rider', {
    isOnline: true, vehicleType: 'bike', vehicleName: 'Test Bike', vehicleNumber: 'AP03BX0001', currentRating: 4.6,
    currentLocation: { type: 'Point', coordinates: [80.943, 26.911] }, lastLocationAt: new Date(),
    kycDocuments: {
      photo: '/uploads/rider-documents/ravi.png',
      aadhaar: '/uploads/rider-documents/secret-aadhaar.png',
    },
  });
  // Nothing filled in beyond the name and number.
  kiran = await person('Kiran', 'rider', { isOnline: true });
  shop = await Restaurant.create({
    name: 'Test Kitchen', owner: owner._id, status: 'approved', isActive: true, isEnabled: true, isApproved: true, isOpen: true,
    address: { street: '1 Test Street', city: 'Lucknow', coordinates: { latitude: 26.91, longitude: 80.942 } },
  });
});
after(async () => { await mongoose.disconnect(); await mongo?.stop(); });

let order;
beforeEach(async () => {
  await Order.deleteMany({});
  order = await Order.create({
    userId: customer._id, restaurantId: shop._id,
    items: [{ foodItemId: new mongoose.Types.ObjectId(), name: 'Dosa', quantity: 1, price: 100 }],
    subtotal: 100, deliveryFee: 40, total: 140, status: 'Waiting for Confirmation',
    paymentMethod: 'razorpay', paymentStatus: 'paid',
    deliveryAddress: { street: '1 Test Road', city: 'Lucknow', coordinates: { latitude: 26.93, longitude: 80.95 } },
    timeline: [{ status: 'Waiting for Confirmation', timestamp: new Date() }],
  });
});

test('the rider is on both screens from the moment they accept until after delivery', async () => {
  await everywhere(order, null, 'Waiting for Confirmation');
  await vendorTo(order, 'Order Confirmed');
  await vendorTo(order, 'Processing');
  await vendorTo(order, 'Ready');
  await everywhere(order, null, 'Ready');

  await assign(order, ravi);
  const waiting = await everywhere(order, null, 'Ready');
  assert.equal(waiting.position, null, 'nor is their position given out before they accept');

  await riderStep(ravi, order, 'accept');
  const seen = await everywhere(order, 'Ravi', 'Ready');
  for (const card of [seen.restaurant, seen.tracking, seen.myOrders]) {
    assert.equal(card.phone, ravi.phone);
    assert.equal(card.vehicleNumber, 'AP03BX0001');
    assert.equal(card.vehicle, 'Test Bike · AP03BX0001');
    assert.equal(card.rating, 4.6);
    assert.match(card.photo, /ravi\.png\?exp=\d+&sig=/, 'the photo link opens');
  }
  assert.ok(!seen.raw.includes('aadhaar'), 'no ID document goes out with it');
  assert.ok(!seen.raw.includes(ravi.email));

  await riderStep(ravi, order, 'pickup-done');
  await everywhere(order, 'Ravi', 'OnWay');
  await riderStep(ravi, order, 'on-the-way');
  await everywhere(order, 'Ravi', 'OnWay');
  await riderStep(ravi, order, 'deliver');
  await everywhere(order, 'Ravi', 'Delivered');

  const console_ = await ok(request(app).get(`/admin/orders/${order._id}`));
  assert.equal(console_.body.data.order.riderId.name, 'Ravi');
});

test('a new rider replaces the old one once they accept, with only what they filled in', async () => {
  for (const status of ['Order Confirmed', 'Processing', 'Ready']) await vendorTo(order, status);
  await assign(order, ravi);
  await riderStep(ravi, order, 'accept');
  await assign(order, kiran);
  await everywhere(order, null, 'Ready');
  await riderStep(kiran, order, 'accept');
  const { restaurant } = await everywhere(order, 'Kiran', 'Ready');
  assert.equal(restaurant.phone, kiran.phone);
  assert.equal(restaurant.rating, null);
  assert.equal(restaurant.photo, null);
  assert.equal(restaurant.vehicle, '');
});
