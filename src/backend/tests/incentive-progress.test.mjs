/**
 * Incentives from the admin creating one to the rider being paid for it:
 * what counts, in which period, and how many times.
 *
 *     node --test tests/incentive-progress.test.mjs
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-not-used-anywhere-else';
delete process.env.MONGODB_URI;

const { default: express } = await import('express');
const { default: request } = await import('supertest');
const { default: mongoose } = await import('mongoose');
const { MongoMemoryReplSet } = await import('mongodb-memory-server');

const { incentiveWindow, matchesConditions, onlineHoursIn } = await import('../utils/incentiveRules.js');
const { default: IncentiveService } = await import('../services/incentiveService.js');
const { settleDelivery } = await import('../services/riderStageService.js');
const { processRiderReferralReward } = await import('../services/riderEarningsService.js');
const { billingPeriod, riderStatementData } = await import('../services/paymentStatementService.js');
const { getRiderIncentives } = await import('../controllers/riderIncentivesController.js');
const { default: adminIncentivesRoutes } = await import('../routes/admin/adminIncentivesRoutes.js');
const { default: push } = await import('../services/pushNotificationService.js');
const { default: IncentiveTemplate } = await import('../models/IncentiveTemplate.js');
const { default: RiderIncentiveProgress } = await import('../models/RiderIncentiveProgress.js');
const { default: RiderEarning } = await import('../models/RiderEarning.js');
const { default: RiderWallet } = await import('../models/RiderWallet.js');
const { default: Order } = await import('../models/Order.js');
const { default: User } = await import('../models/User.js');

let sent;
push.sendToUser = async (to, note, data) => { sent.push({ to, note, data }); return true; };

let mongo; let rider; let admin;
const app = express();
app.use(express.json());
app.get('/incentives', (req, _res, next) => { req.riderId = String(rider._id); next(); }, getRiderIncentives);
// What adminProtect leaves on the request.
app.use('/admin/incentives', (req, _res, next) => { req.user = admin; next(); }, adminIncentivesRoutes);

const HOUR = 60 * 60 * 1000;
const offer = (fields = {}) => IncentiveTemplate.create({
  name: 'Two trips', description: 'd', type: 'orders_completed', targetValue: 2, rewardAmount: 100,
  periodType: 'weekly', createdBy: admin._id, ...fields,
});
const deliver = async (fields = {}) => {
  const _id = new mongoose.Types.ObjectId();
  await Order.collection.insertOne({
    _id, orderNumber: `T-${String(_id).slice(-6)}`, riderId: rider._id, restaurantId: new mongoose.Types.ObjectId(),
    deliveryFee: 40, total: 300, status: 'Delivered', createdAt: new Date(), updatedAt: new Date(), ...fields,
  });
  const order = await Order.findById(_id);
  await settleDelivery(order);
  return order;
};
const listed = async () => (await request(app).get('/incentives')).body.data;
const paid = () => RiderEarning.countDocuments({ incentiveProgressId: { $type: 'objectId' } });
const balance = async () => (await RiderWallet.findOne({ riderId: rider._id }).lean())?.balance ?? 0;

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri('reditoe_incentive_progress_test'));
  await Promise.all([RiderEarning.init(), RiderWallet.init(), RiderIncentiveProgress.init()]);
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  sent = [];
  await Promise.all([User, IncentiveTemplate, RiderIncentiveProgress, RiderEarning, RiderWallet].map((m) => m.deleteMany({})));
  await Order.collection.deleteMany({});
  const person = (name, role, phone) => User.create({ name, role, phone, email: `${name}@example.test`, password: 'not-used-anywhere-1A!' });
  rider = await person('Ravi', 'rider', '+919811111111');
  admin = await person('Admin', 'admin', '+919833333333');
});

describe('the rules', () => {
  // Friday 1 January 2027, 02:00 in India; still 31 December in UTC.
  const now = new Date('2026-12-31T20:30:00Z');
  const createdAt = new Date('2026-01-01');

  test('periods are Indian days, weeks from Monday, months, or the given dates', () => {
    const span = (t) => { const w = incentiveWindow({ createdAt, ...t }, now); return w && [w.start.toISOString(), w.end.toISOString()]; };
    assert.deepEqual(span({ periodType: 'daily' }), ['2026-12-31T18:30:00.000Z', '2027-01-01T18:30:00.000Z']);
    assert.deepEqual(span({ periodType: 'weekly' }), ['2026-12-27T18:30:00.000Z', '2027-01-03T18:30:00.000Z']);
    assert.deepEqual(span({ periodType: 'monthly' }), ['2026-12-31T18:30:00.000Z', '2027-01-31T18:30:00.000Z']);
    const custom = { periodType: 'custom', periodStart: new Date('2027-01-05'), periodEnd: new Date('2027-01-06') };
    assert.equal(span(custom), null);
  });

  test('nothing before the incentive was created counts', () => {
    const made = new Date('2026-12-30T00:00:00Z');
    const w = incentiveWindow({ periodType: 'weekly', createdAt: made }, now);
    assert.equal(w.start, made);
    assert.equal(w.period.toISOString(), '2026-12-27T18:30:00.000Z');
  });

  test('order value, hours, days and areas are checked', () => {
    const order = { total: 200, distanceKmUsed: 3, deliveryAddress: { street: '1 KT Road', city: 'Tirupati' } };
    const ok = (conditions, at = '2027-01-01T13:30:00Z', type = 'orders_completed') => matchesConditions({ type, conditions }, order, new Date(at));
    assert.equal(ok({}), true);
    assert.equal(ok({ minOrderValue: 201 }), false);
    assert.equal(ok({ maxDistance: 2 }), false);
    assert.equal(ok({ timeRestrictions: ['peak_hours'] }), true); // 19:00
    assert.equal(ok({ timeRestrictions: ['morning'] }), false);
    assert.equal(ok({}, '2027-01-01T16:30:00Z', 'peak_hours'), false); // 22:00
    assert.equal(ok({ timeRestrictions: ['weekend_only'] }), false);
    assert.equal(ok({ timeRestrictions: ['weekend_only'] }, '2027-01-02T13:30:00Z'), true);
    assert.equal(ok({ areaRestrictions: ['tirupati'] }), true);
    assert.equal(ok({ areaRestrictions: ['Chennai'] }), false);
    assert.equal(ok({}, undefined, 'area_based'), false);
  });

  test('time on duty is cut to the window and to now', () => {
    const at = (h) => new Date(now.getTime() + h * HOUR);
    const window = { start: at(-4), end: at(4) };
    const history = [
      { status: true, timestamp: at(-6) }, { status: false, timestamp: at(-3) },
      { status: true, timestamp: at(-1.5) },
    ];
    assert.equal(onlineHoursIn(history, window, now), 2.5);
  });
});

describe('from delivery to wallet', () => {
  test('each delivery counts once and the last one pays, without a claim', async () => {
    await offer();
    const first = await deliver();
    await settleDelivery(first);
    const [row] = await listed();
    assert.deepEqual([row.progress, row.target, row.reward, row.title, row.status], [1, 2, 100, 'Two trips', 'active']);
    assert.equal(await balance(), 36);

    await deliver();
    assert.equal(await balance(), 172);
    assert.equal(await paid(), 1);
    assert.deepEqual(await listed(), []);
    assert.deepEqual(sent.map((s) => s.data.type), ['incentive_paid']);
  });

  test('opening the app and delivering at the same time still pay once', async () => {
    await offer({ targetValue: 1 });
    await Promise.all([deliver(), listed(), listed(), listed()]);
    await Promise.all(Array.from({ length: 5 }, listed));
    assert.equal(await paid(), 1);
    assert.equal(await RiderIncentiveProgress.countDocuments(), 1);
    assert.equal(await balance(), 136);
  });

  test('maxClaims is the limit, and each claim needs the whole target again', async () => {
    await offer({ maxClaims: 2 });
    const payments = [];
    for (let i = 0; i < 7; i += 1) {
      await deliver();
      payments.push(await paid());
    }
    assert.deepEqual(payments, [0, 1, 1, 2, 2, 2, 2]);
  });

  test('the next period starts from nothing and can be earned again', async () => {
    const template = await offer({ periodType: 'daily', targetValue: 1 });
    await deliver();
    assert.equal(await paid(), 1);
    // As if all of that was yesterday.
    const back = (key) => ({ $dateSubtract: { startDate: `$${key}`, unit: 'day', amount: 1 } });
    await RiderEarning.collection.updateMany({}, [{ $set: { createdAt: back('createdAt') } }]);
    await RiderIncentiveProgress.collection.updateMany({}, [{ $set: { periodStart: back('periodStart'), expiresAt: back('expiresAt') } }]);
    await IncentiveTemplate.collection.updateOne({ _id: template._id }, { $set: { createdAt: new Date(Date.now() - 9 * 24 * HOUR) } });
    assert.equal((await listed())[0].progress, 0);
    await deliver();
    assert.equal(await paid(), 2);
  });

  test('deliveries from before the incentive existed pay nothing', async () => {
    await deliver();
    await deliver();
    await offer();
    assert.equal((await listed())[0].progress, 0);
    assert.equal(await paid(), 0);
  });

  test('an earnings target counts deliveries, not the incentives themselves', async () => {
    await offer({ targetValue: 1, rewardAmount: 500 });
    await offer({ name: 'Earn 100', type: 'earnings_target', targetValue: 100, rewardAmount: 20 });
    await deliver();
    const rows = await listed();
    assert.deepEqual(rows.map((r) => [r.title, r.progress]), [['Earn 100', 36]]);
  });

  test('a minimum rating and a named list of riders are kept to', async () => {
    await offer({ targetValue: 1, conditions: { minRating: 4 } });
    await offer({ targetValue: 1, targetRiderIds: [admin._id] });
    await offer({ targetValue: 1, isActive: false });
    await deliver();
    assert.equal(await paid(), 0);
    assert.deepEqual(await listed(), []);
  });

  test('a rating incentive never pays by itself', async () => {
    await User.updateOne({ _id: rider._id }, { $set: { currentRating: 5 } });
    await offer({ type: 'rating_target', targetValue: 4.5 });
    await deliver();
    assert.equal(await paid(), 0);
  });

  test('a payment that failed is made later, even after the period has ended', async () => {
    await offer({ targetValue: 1 });
    const pay = IncentiveService.createIncentiveEarning;
    IncentiveService.createIncentiveEarning = async () => { throw new Error('database busy'); };
    try {
      await deliver();
    } finally {
      IncentiveService.createIncentiveEarning = pay;
    }
    assert.equal(await balance(), 36);
    const [owed] = await RiderIncentiveProgress.find();
    assert.equal(owed.status, 'completed');
    const ended = new Date(Date.now() - HOUR);
    await RiderIncentiveProgress.collection.updateOne({ _id: owed._id }, {
      $set: { completedAt: new Date(ended.getTime() - HOUR), expiresAt: ended, periodStart: new Date(ended.getTime() - 24 * HOUR) },
    });
    await RiderEarning.collection.updateMany({}, { $set: { createdAt: new Date(ended.getTime() - 48 * HOUR) } });
    await IncentiveTemplate.updateMany({}, { isActive: false });
    await listed();
    await listed();
    assert.equal(await balance(), 136);
  });

  test('a delivery, a bonus release and an incentive at the same moment all reach the wallet', async () => {
    await RiderWallet.create({ riderId: rider._id, bonusBalance: 60 });
    await offer({ targetValue: 1, rewardAmount: 100, maxClaims: 4 });
    await Promise.all([deliver(), deliver(), deliver(), listed(), deliver(), listed()]);
    await listed();
    // Four deliveries at 36, four releases of 15, four incentives of 100.
    assert.equal(await balance(), 144 + 60 + 400);
    const wallet = await RiderWallet.findOne({ riderId: rider._id });
    assert.deepEqual([wallet.bonusBalance, wallet.bonusConverted, wallet.bonusLedger.length], [0, 60, 4]);
    assert.equal(wallet.totalEarnings, 544);
  });
});

describe('the admin side', () => {
  const create = (fields = {}) => request(app).post('/admin/incentives/templates').send({
    name: 'Trips', description: 'd', type: 'orders_completed', targetValue: 1, rewardAmount: 60, periodType: 'weekly', ...fields,
  });

  test('an incentive can be created, reaches the rider, and is paid', async () => {
    const made = await create();
    assert.equal(made.status, 201, made.body.message);
    assert.equal(made.body.data.createdBy, String(admin._id));
    assert.equal((await listed()).length, 1);
    await deliver();
    assert.equal(await balance(), 96);
  });

  test('assigning to a rider adds them to an incentive meant for others', async () => {
    const { _id } = (await create({ targetRiderIds: [admin._id] })).body.data;
    assert.deepEqual(await listed(), []);
    const assigned = await request(app).post(`/admin/incentives/templates/${_id}/assign`).send({ riderIds: [rider._id] });
    assert.equal(assigned.status, 200, assigned.body.message);
    assert.equal(assigned.body.data.length, 1);
    assert.equal((await listed()).length, 1);
  });
});

test('a referral reward stores a row and credits the wallet', async () => {
  for (const type of ['rider_signup', 'rider_signup', 'vendor_signup']) {
    const result = await processRiderReferralReward(rider._id, type);
    assert.equal(result.success, true, result.error);
  }
  assert.equal(await balance(), 400);
  assert.equal(await RiderEarning.countDocuments({ riderId: rider._id }), 3);
  assert.equal((await processRiderReferralReward(rider._id, 'other')).success, false);

  const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const { data } = await riderStatementData(rider._id, billingPeriod(day, day));
  assert.deepEqual(data.rows.map((r) => r.orderNumber), ['Referral', 'Referral', 'Referral']);
  assert.equal(data.summary.incentive, 400);
});
