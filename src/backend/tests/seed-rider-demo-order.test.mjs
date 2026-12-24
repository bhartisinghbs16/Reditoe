/**
 * The rider demo-order seed, against an in-memory database:
 *
 *     node --test tests/seed-rider-demo-order.test.mjs
 *
 * An offline partner is refused; an online partner near the Test Kitchen gets
 * an order that the real radius dispatch then offers to them; --remove takes
 * it back.
 */
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-not-used-anywhere-else';
delete process.env.MONGODB_URI;

const { default: mongoose } = await import('mongoose');
const { MongoMemoryServer } = await import('mongodb-memory-server');
const { seedTestRestaurant } = await import('../scripts/seed-test-restaurant.mjs');
const { seedRiderDemoOrder, DEMO_TAG, NEAR_ME_OUTLET } = await import('../scripts/seed-rider-demo-order.mjs');
const { default: Restaurant } = await import('../models/Restaurant.js');
const { default: FoodItem } = await import('../models/FoodItem.js');
const { advanceRadiusDispatches } = await import('../services/radiusDispatchService.js');
const { default: Order } = await import('../models/Order.js');
const { default: User } = await import('../models/User.js');

let mongo;
let rider;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('reditoe_rider_demo_test'));
  await User.create({
    name: 'Demo Vendor', email: 'vendor9000003594@example.test', phone: '+919000003594',
    password: 'not-used-anywhere-1A!', role: 'vendor', isVerified: true,
  });
  await seedTestRestaurant({ latitude: 26.91, longitude: 80.942, vendor: '9000003594' }, { apply: true });
  rider = await User.create({
    name: 'Test Delivery Partner', email: 'rider@example.test', phone: '9000002900',
    password: 'not-used-anywhere-1A!', role: 'rider', kycStatus: 'approved', riderId: 'RID-TEST2900',
    isOnline: false,
  });
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

test('refuses while the partner is offline', async () => {
  const res = await seedRiderDemoOrder({ rider: '9000002900' }, { apply: true });
  assert.ok(res.problems.some((p) => /OFFLINE/.test(p)));
  assert.equal(await Order.countDocuments({ notes: DEMO_TAG }), 0);
});

test('online partner near the kitchen is offered the order by the real dispatch', async () => {
  await User.updateOne(
    { _id: rider._id },
    { $set: { isOnline: true, currentLocation: { type: 'Point', coordinates: [80.9425, 26.9105] } } }
  );

  const dry = await seedRiderDemoOrder({ rider: '9000002900' });
  assert.deepEqual(dry.problems, []);
  assert.equal(await Order.countDocuments({ notes: DEMO_TAG }), 0);

  const done = await seedRiderDemoOrder({ rider: '9000002900' }, { apply: true });
  assert.deepEqual(done.problems, []);
  assert.equal(done.order.status, 'Order Confirmed');
  assert.equal(done.order.deliveryFee, 45);

  await advanceRadiusDispatches(new Date());
  const placed = await Order.findById(done.order._id).lean();
  assert.equal(placed.radiusDispatch.state, 'running');
  assert.ok(placed.radiusDispatch.offeredTo.map(String).includes(String(rider._id)));

  await seedRiderDemoOrder({ rider: '9000002900', remove: true }, { apply: true });
  assert.equal(await Order.countDocuments({ notes: DEMO_TAG }), 0);
});

test('refuses a partner too far from any restaurant', async () => {
  await User.updateOne({ _id: rider._id }, { $set: { currentLocation: { type: 'Point', coordinates: [77.209, 28.6139] } } });
  const res = await seedRiderDemoOrder({ rider: '9000002900' });
  assert.ok(res.problems.some((p) => /km from the partner/.test(p)));
});

test('--near-me puts a hidden kitchen next to a far-away partner and the order reaches them', async () => {
  // Still in Delhi from the test above, far from every restaurant.
  const dry = await seedRiderDemoOrder({ rider: '9000002900', nearMe: true });
  assert.deepEqual(dry.problems, []);
  assert.equal(await Restaurant.countDocuments({ outletId: NEAR_ME_OUTLET }), 0);

  const done = await seedRiderDemoOrder({ rider: '9000002900', nearMe: true }, { apply: true });
  assert.deepEqual(done.problems, []);
  const kitchen = await Restaurant.findOne({ outletId: NEAR_ME_OUTLET }).lean();
  assert.equal(kitchen.isEnabled, false, 'hidden from the customer app');
  assert.equal(String(done.order.restaurantId), String(kitchen._id));

  await advanceRadiusDispatches(new Date());
  const placed = await Order.findById(done.order._id).lean();
  assert.ok(placed.radiusDispatch.offeredTo.map(String).includes(String(rider._id)));

  // A second run reuses the same kitchen.
  await seedRiderDemoOrder({ rider: '9000002900', nearMe: true }, { apply: true });
  assert.equal(await Restaurant.countDocuments({ outletId: NEAR_ME_OUTLET }), 1);
  assert.equal(await FoodItem.countDocuments({ restaurantId: kitchen._id }), 2);
});
