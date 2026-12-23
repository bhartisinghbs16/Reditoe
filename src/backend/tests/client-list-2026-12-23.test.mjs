/**
 * The 23 Dec client list, the parts that live on the server:
 *
 *  - referral settings saved in the admin panel stay saved and reach the apps
 *  - the admin restaurant list answers its search box and filters
 *  - delivery partners can refer partners and restaurants, paid to their wallet
 *
 *     node --test tests/client-list-2026-12-23.test.mjs
 */
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-not-used-anywhere-else';
delete process.env.MONGODB_URI;

const { default: express } = await import('express');
const { default: request } = await import('supertest');
const { default: mongoose } = await import('mongoose');
const { MongoMemoryServer } = await import('mongodb-memory-server');

const { getSettings, updateSettings } = await import('../controllers/admin/adminSettingsController.js');
const { getRestaurants } = await import('../controllers/admin/adminRestaurantController.js');
const { createMyReferralInvite, getMyReferralInvites } = await import('../controllers/user/referralController.js');
const { registerReferralInvite, approveReferralInvite, getReferralProgramConfig } = await import(
  '../services/referralService.js'
);
const { default: User } = await import('../models/User.js');
const { default: Restaurant } = await import('../models/Restaurant.js');
const { default: Settings } = await import('../models/Settings.js');
const { default: ReferralInvite } = await import('../models/ReferralInvite.js');
const { default: RiderWallet } = await import('../models/RiderWallet.js');
const { default: Wallet } = await import('../models/Wallet.js');

const asUser = async (req, _res, next) => {
  req.user = await User.findById(req.headers['x-user-id']);
  next();
};

const app = express();
app.use(express.json());
app.get('/admin/settings', asUser, getSettings);
app.put('/admin/settings', asUser, updateSettings);
app.get('/admin/restaurants', asUser, getRestaurants);
app.post('/referral/invites', asUser, createMyReferralInvite);
app.get('/referral/invites', asUser, getMyReferralInvites);

let mongo;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('reditoe_client_list_1223_test'));
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

let admin;
let rider;
let customer;
beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Restaurant.deleteMany({}),
    Settings.deleteMany({}),
    ReferralInvite.deleteMany({}),
    RiderWallet.deleteMany({}),
    Wallet.deleteMany({}),
  ]);
  const make = (name, phone, role) =>
    User.create({ name, email: `${name.toLowerCase()}@example.test`, phone, role, password: 'not-used-anywhere-1A!' });
  admin = await make('Admin', '+919800000000', 'admin');
  rider = await make('Rahul', '+919811111111', 'rider');
  customer = await make('Asha', '+919876543210', 'user');
});

const as = (user) => ({ 'x-user-id': String(user._id) });

describe('referral settings', () => {
  test('amounts and the on switch survive a save and a reload', async () => {
    const saved = await request(app)
      .put('/admin/settings')
      .set(as(admin))
      .send({
        referralSettings: {
          enabled: true,
          userReferralAmount: 30,
          vendorReferralAmount: 200,
          deliveryReferralAmount: 75,
        },
      });
    assert.equal(saved.status, 200, saved.body.message);

    const loaded = await request(app).get('/admin/settings').set(as(admin));
    const referral = loaded.body.data.settings.referralSettings;
    assert.equal(referral.enabled, true);
    assert.equal(referral.userReferralAmount, 30);
    assert.equal(referral.vendorReferralAmount, 200);
    assert.equal(referral.deliveryReferralAmount, 75);

    const config = await getReferralProgramConfig();
    assert.equal(config.enabled, true);
    assert.equal(config.userReferralAmount, 30);
  });

  test('an edit sent beside the echoed settings wins over the stale copy', async () => {
    await request(app)
      .put('/admin/settings')
      .set(as(admin))
      .send({ referralSettings: { enabled: false, userReferralAmount: 0 } });
    const loaded = await request(app).get('/admin/settings').set(as(admin));

    // What the console used to send: everything it loaded, plus the edit.
    const res = await request(app)
      .put('/admin/settings')
      .set(as(admin))
      .send({
        settings: loaded.body.data.settings,
        referralSettings: { ...loaded.body.data.settings.referralSettings, enabled: true, userReferralAmount: 40 },
      });
    assert.equal(res.status, 200, res.body.message);

    const after = await Settings.findOne().lean();
    assert.equal(after.referralSettings.enabled, true);
    assert.equal(after.referralSettings.userReferralAmount, 40);
  });
});

describe('admin restaurant search', () => {
  beforeEach(async () => {
    const owner = await User.create({
      name: 'Priya Kapoor',
      email: 'priya@kitchen.test',
      phone: '+919822222222',
      role: 'vendor',
      password: 'not-used-anywhere-1A!',
    });
    await Restaurant.collection.insertMany([
      { name: 'Spice Garden', owner: owner._id, status: 'approved', isEnabled: true, categories: ['North Indian'], address: { city: 'Lucknow' }, createdAt: new Date() },
      { name: 'Burger Barn', status: 'approved', isEnabled: false, categories: ['Fast Food'], address: { city: 'Kanpur' }, createdAt: new Date() },
      { name: 'Dosa Corner', status: 'pending', isEnabled: false, categories: ['South Indian'], address: { city: 'Lucknow' }, createdAt: new Date() },
    ]);
  });

  const names = (res) => res.body.data.restaurants.map((r) => r.name).sort();

  test('search matches the name, case ignored', async () => {
    const res = await request(app).get('/admin/restaurants').query({ search: 'spice' }).set(as(admin));
    assert.deepEqual(names(res), ['Spice Garden']);
    assert.equal(res.body.total, 1);
  });

  test("search matches the owner's phone and email", async () => {
    const byPhone = await request(app).get('/admin/restaurants').query({ search: '9822222222' }).set(as(admin));
    assert.deepEqual(names(byPhone), ['Spice Garden']);
    const byEmail = await request(app).get('/admin/restaurants').query({ search: 'priya@' }).set(as(admin));
    assert.deepEqual(names(byEmail), ['Spice Garden']);
  });

  test('city, cuisine and status filters apply', async () => {
    const city = await request(app).get('/admin/restaurants').query({ city: 'Lucknow' }).set(as(admin));
    assert.deepEqual(names(city), ['Dosa Corner', 'Spice Garden']);
    const cuisine = await request(app).get('/admin/restaurants').query({ cuisine: 'Fast Food' }).set(as(admin));
    assert.deepEqual(names(cuisine), ['Burger Barn']);
    const active = await request(app).get('/admin/restaurants').query({ status: 'active' }).set(as(admin));
    assert.deepEqual(names(active), ['Spice Garden']);
    const suspended = await request(app).get('/admin/restaurants').query({ status: 'suspended' }).set(as(admin));
    assert.deepEqual(names(suspended), ['Burger Barn']);
  });

  test('a search with regex characters is taken literally', async () => {
    const res = await request(app).get('/admin/restaurants').query({ search: '.*' }).set(as(admin));
    assert.equal(res.status, 200);
    assert.equal(res.body.total, 0);
  });
});

describe('delivery partner referrals', () => {
  beforeEach(async () => {
    await Settings.create({
      referralSettings: { enabled: true, userReferralAmount: 30, vendorReferralAmount: 200, deliveryReferralAmount: 75 },
    });
  });

  test('a partner gets a link for a partner and for a restaurant, not for a customer', async () => {
    const partner = await request(app).post('/referral/invites').set(as(rider)).send({ targetType: 'delivery_partner' });
    assert.equal(partner.status, 201, partner.body.message);
    assert.match(partner.body.data.code, /^REF-RDR-/);
    assert.equal(partner.body.data.rewardAmount, 75);
    assert.ok(partner.body.data.link.includes(partner.body.data.code));

    const vendor = await request(app).post('/referral/invites').set(as(rider)).send({ targetType: 'vendor' });
    assert.equal(vendor.status, 201);
    assert.equal(vendor.body.data.rewardAmount, 200);

    const user = await request(app).post('/referral/invites').set(as(rider)).send({ targetType: 'user' });
    assert.equal(user.status, 403);

    const list = await request(app).get('/referral/invites').set(as(rider));
    assert.equal(list.body.data.totals.total, 2);
    assert.equal(list.body.data.amounts.delivery_partner, 75);
  });

  test('when the referred partner is approved, the reward lands in the rider wallet', async () => {
    const created = await request(app).post('/referral/invites').set(as(rider)).send({ targetType: 'delivery_partner' });
    const newcomer = await User.create({
      name: 'Vikas', email: 'vikas@example.test', phone: '+919833333333', role: 'rider', password: 'not-used-anywhere-1A!',
    });
    await registerReferralInvite({ code: created.body.data.code, targetType: 'delivery_partner', entityId: newcomer._id });
    await approveReferralInvite({ entityId: newcomer._id, targetType: 'delivery_partner', approved: true });

    const wallet = await RiderWallet.findOne({ riderId: rider._id }).lean();
    assert.equal(wallet.bonusBalance, 75);
    assert.equal(wallet.bonusLedger[0].type, 'referral_bonus');
    assert.equal(await Wallet.countDocuments({ userId: rider._id }), 0, 'no customer wallet for a rider');

    const invite = await ReferralInvite.findOne({ code: created.body.data.code }).lean();
    assert.equal(invite.status, 'rewarded');
    const after = await User.findById(rider._id).lean();
    assert.equal(after.referralEarnings, 75);
  });

  test('a customer can still invite, as before', async () => {
    const res = await request(app).post('/referral/invites').set(as(customer)).send({ targetType: 'vendor' });
    assert.equal(res.status, 201);
  });
});
