/**
 * A completed incentive pays the rider once and leaves one earning row.
 *
 * Runs on a one-node replica set because the award is a transaction.
 *
 *     node --test tests/incentive-earnings.test.mjs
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

const { claimIncentive } = await import('../controllers/riderIncentivesController.js');
const { getRiderEarnings, getRiderWallet, getRiderAnalytics } = await import('../controllers/riderEarningsController.js');
const { getRiderPayouts } = await import('../controllers/admin/adminRiderFinanceController.js');
const { processRiderEarnings } = await import('../services/riderEarningsService.js');
const { billingPeriod, processPayment, renderDocument, riderStatementData } = await import('../services/paymentStatementService.js');
const { default: push } = await import('../services/pushNotificationService.js');
const { default: IncentiveTemplate } = await import('../models/IncentiveTemplate.js');
const { default: RiderIncentiveProgress } = await import('../models/RiderIncentiveProgress.js');
const { default: RiderEarning } = await import('../models/RiderEarning.js');
const { default: RiderWallet } = await import('../models/RiderWallet.js');
const { default: PaymentStatement } = await import('../models/PaymentStatement.js');
const { default: Order } = await import('../models/Order.js');
const { default: User } = await import('../models/User.js');

push.sendToUser = async () => true;

let mongo; let rider; let other; let actor;
const app = express();
app.use(express.json());
app.use((req, _res, next) => { req.riderId = String(actor._id); next(); });
app.post('/incentives/:id/claim', claimIncentive);
app.get('/earnings', getRiderEarnings);
app.get('/wallet', getRiderWallet);
app.get('/analytics', getRiderAnalytics);
app.get('/admin/riders/:id/payouts', getRiderPayouts);

const DAY_MS = 24 * 60 * 60 * 1000;
const person = (name, phone) => User.create({
  name, phone, email: `${name}@example.test`, role: 'rider', password: 'not-used-anywhere-1A!',
});
/** An incentive the rider has finished and not claimed. */
const completed = async (rewardAmount = 100, fields = {}) => {
  const template = await IncentiveTemplate.create({
    name: `Ten trips ${rewardAmount}`, description: 'Ten deliveries', type: 'orders_completed',
    targetValue: 10, rewardAmount, createdBy: rider._id,
  });
  return RiderIncentiveProgress.create({
    riderId: rider._id, templateId: template._id, targetProgress: 10, currentProgress: 10, rewardAmount,
    status: 'completed', completedAt: new Date(), expiresAt: new Date(Date.now() + DAY_MS), ...fields,
  });
};
const claim = (progress) => request(app).post(`/incentives/${progress._id}/claim`);
const deliver = async (deliveryFee = 40) => {
  const _id = new mongoose.Types.ObjectId();
  await Order.collection.insertOne({
    _id, orderNumber: `T-${String(_id).slice(-6)}`, riderId: rider._id, restaurantId: new mongoose.Types.ObjectId(),
    deliveryFee, status: 'Delivered', createdAt: new Date(), updatedAt: new Date(),
  });
  assert.equal((await processRiderEarnings(_id)).success, true);
  return _id;
};
const walletOf = (who) => RiderWallet.findOne({ riderId: who._id }).lean();

before(async () => {
  mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(mongo.getUri('reditoe_incentive_test'));
  await Promise.all([RiderEarning.init(), RiderWallet.init(), PaymentStatement.init()]);
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});
beforeEach(async () => {
  await Promise.all([User, IncentiveTemplate, RiderIncentiveProgress, RiderEarning, RiderWallet, PaymentStatement]
    .map((m) => m.deleteMany({})));
  await Order.collection.deleteMany({});
  rider = await person('Ravi', '+919811111111');
  other = await person('Asha', '+919822222222');
  actor = rider;
});

describe('claiming', () => {
  test('credits the wallet once and stores one earning row', async () => {
    const progress = await completed(100);
    const res = await claim(progress);
    assert.equal(res.status, 200, res.body.message);
    assert.equal(res.body.data.status, 'claimed');

    const wallet = await walletOf(rider);
    assert.equal(wallet.balance, 100);
    assert.equal(wallet.totalEarnings, 100);
    assert.ok(wallet.lastEarningDate);

    const rows = await RiderEarning.find({ riderId: rider._id });
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, 'earned');
    assert.equal(rows[0].incentive, 100);
    assert.equal(rows[0].totalEarning, 100);
    assert.equal(rows[0].orderId, undefined);
    assert.equal(String(rows[0].incentiveProgressId), String(progress._id));
    assert.equal(String(rows[0].relatedIncentives[0].templateId), String(progress.templateId));
  });

  test('again, or many times at once, pays nothing more', async () => {
    const progress = await completed(100);
    const answers = await Promise.all(Array.from({ length: 6 }, () => claim(progress)));
    assert.deepEqual(answers.map((r) => r.status).sort(), [200, 400, 400, 400, 400, 400]);
    assert.equal((await claim(progress)).status, 400);
    assert.equal((await walletOf(rider)).balance, 100);
    assert.equal(await RiderEarning.countDocuments(), 1);
  });

  test('several incentives each keep their own row', async () => {
    for (const amount of [100, 50, 25]) assert.equal((await claim(await completed(amount))).status, 200);
    assert.equal((await walletOf(rider)).balance, 175);
    assert.equal(await RiderEarning.countDocuments({ riderId: rider._id }), 3);
  });

  test('a rider cannot claim what another rider finished', async () => {
    const progress = await completed(100);
    actor = other;
    assert.notEqual((await claim(progress)).status, 200);
    assert.equal(await walletOf(other), null);
    assert.equal((await RiderIncentiveProgress.findById(progress._id)).claimed, false);
  });

  test('an unfinished or expired incentive pays nothing', async () => {
    const early = await completed(100, { status: 'active', currentProgress: 3 });
    const late = await completed(100);
    await RiderIncentiveProgress.collection.updateOne({ _id: late._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal((await claim(early)).status, 400);
    assert.equal((await claim(late)).status, 400);
    assert.equal(await walletOf(rider), null);
  });

  test('a row that cannot be stored undoes the claim and the credit, and a retry then pays', async () => {
    const progress = await completed(100);
    const save = RiderEarning.prototype.save;
    RiderEarning.prototype.save = async () => { throw new Error('disk full'); };
    try {
      assert.equal((await claim(progress)).status, 500);
    } finally {
      RiderEarning.prototype.save = save;
    }
    assert.equal(await walletOf(rider), null);
    assert.equal((await RiderIncentiveProgress.findById(progress._id)).status, 'completed');

    assert.equal((await claim(progress)).status, 200);
    assert.equal((await walletOf(rider)).balance, 100);
  });

  test('one claimed before this fix, with no row, is refused and nothing is written', async () => {
    const progress = await completed(100, { status: 'claimed', claimed: true, claimedAt: new Date() });
    await RiderWallet.create({ riderId: rider._id, balance: 100, totalEarnings: 100 });
    assert.equal((await claim(progress)).status, 400);
    assert.equal((await walletOf(rider)).balance, 100);
    assert.equal(await RiderEarning.countDocuments(), 0);
  });
});

describe('the unique index', () => {
  const row = (fields) => RiderEarning.create({
    riderId: rider._id, restaurantId: new mongoose.Types.ObjectId(), deliveryFee: 40, totalEarning: 36, ...fields,
  });

  test('an order is still earned once per rider, and still needs its order and restaurant', async () => {
    const orderId = new mongoose.Types.ObjectId();
    await row({ orderId });
    await assert.rejects(row({ orderId }), { code: 11000 });
    await assert.rejects(row({}), /orderId/);
    await assert.rejects(row({ orderId: new mongoose.Types.ObjectId(), restaurantId: null }), /restaurantId/);
  });

  test('an incentive cannot have two rows', async () => {
    const incentiveProgressId = new mongoose.Types.ObjectId();
    await row({ incentiveProgressId, restaurantId: undefined });
    await assert.rejects(row({ incentiveProgressId, restaurantId: undefined }), { code: 11000 });
  });

  /** The live database has the old index until somebody drops it. */
  test('beside the old index the new ones build, a second incentive waits unpaid, and works once it is dropped', async () => {
    const { collection } = RiderEarning;
    await collection.dropIndexes();
    await collection.createIndex({ riderId: 1, orderId: 1 }, { unique: true });
    await RiderEarning.createIndexes();

    assert.equal((await claim(await completed(100))).status, 200);
    const second = await completed(50);
    assert.equal((await claim(second)).status, 500);
    assert.equal((await walletOf(rider)).balance, 100);
    assert.equal((await RiderIncentiveProgress.findById(second._id)).status, 'completed');

    await collection.dropIndex('riderId_1_orderId_1');
    assert.equal((await claim(second)).status, 200);
    assert.equal((await walletOf(rider)).balance, 150);
    const orderId = new mongoose.Types.ObjectId();
    await row({ orderId });
    await assert.rejects(row({ orderId }), { code: 11000 });
  });
});

describe('a row with no order', () => {
  beforeEach(async () => {
    await deliver(40); // pays 36 after commission
    assert.equal((await claim(await completed(100))).status, 200);
    assert.equal((await claim(await completed(50))).status, 200);
  });

  test('is listed in earnings and is not counted as a delivery', async () => {
    const { data } = (await request(app).get('/earnings')).body;
    assert.equal(data.earnings.length, 3);
    const incentives = data.earnings.filter((e) => !e.orderId);
    assert.equal(incentives.length, 2);
    assert.ok(incentives.every((e) => e.orderNumber === null && e.orderDate && e.status === 'earned'));
    assert.deepEqual(incentives.map((e) => e.totalEarning).sort((a, b) => a - b), [50, 100]);

    assert.equal(data.summary.totalEarnings, 186);
    assert.equal(data.summary.totalIncentives, 150);
    assert.equal(data.summary.totalOrders, 1);
    assert.equal(data.summary.avgEarningPerOrder, 36);
    assert.deepEqual(data.periods.month, { total: 186, incentives: 150, penalties: 0, orders: 1 });
    assert.equal(data.pagination.total, 3);
  });

  test('agrees with the wallet, the analytics and the admin panel', async () => {
    const wallet = (await request(app).get('/wallet')).body.data;
    assert.deepEqual([wallet.currentBalance, wallet.totalEarnings, wallet.todayEarnings], [186, 186, 186]);

    const analytics = (await request(app).get('/analytics')).body.data;
    assert.equal(analytics.totalDeliveries, 1);

    const { summary, transactions } = (await request(app).get(`/admin/riders/${rider._id}/payouts`)).body.data;
    assert.deepEqual([summary.deliveries, summary.incentives, summary.totalEarned], [1, 150, 186]);
    assert.equal(transactions.length, 3);
  });

  test('is on the payment statement once', async () => {
    const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const period = billingPeriod(day, day);
    const { data } = await riderStatementData(rider._id, period);
    assert.equal(data.summary.incentive, 150);
    // 40 + 150, less 4 commission and 1% TDS on 190.
    assert.equal(data.summary.netPayable, 184.1);
    assert.deepEqual(data.rows.filter((r) => !r.delivery).map((r) => r.orderNumber), ['Incentive', 'Incentive']);

    const first = await processPayment({ period, payees: 'riders' });
    assert.deepEqual(first.skipped, []);
    assert.equal(first.statements.length, 1);
    assert.equal(first.statements[0].deliveredCount, 1);
    assert.equal(first.statements[0].earningIds.length, 3);
    const pdf = await renderDocument(first.statements[0], 'statement');
    assert.equal(Buffer.from(pdf.buffer).subarray(0, 4).toString(), '%PDF');
    assert.equal((await processPayment({ period, payees: 'riders' })).statements.length, 0);
  });
});
