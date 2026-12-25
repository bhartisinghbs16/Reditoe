/**
 * The admin's Push Notifications screen and marketing campaigns, down to the
 * message handed to Firebase. Firebase itself is a stand-in: nothing is sent.
 *
 *     node --test tests/admin-broadcasts.test.mjs
 */
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-not-used-anywhere-else';
process.env.RAZORPAY_KEY_ID = 'rzp_test_not_a_real_key';
process.env.RAZORPAY_KEY_SECRET = 'not-a-real-secret';
process.env.BREVO_API_KEY = '';
delete process.env.MONGODB_URI;

const { default: express } = await import('express');
const { default: request } = await import('supertest');
const { default: mongoose } = await import('mongoose');
const { MongoMemoryServer } = await import('mongodb-memory-server');
const { default: axios } = await import('axios');
const { signToken } = await import('../utils/jwt.js');
const { default: adminRoutes } = await import('../routes/admin/index.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: Coupon } = await import('../models/Coupon.js');
const { default: Campaign } = await import('../models/Campaign.js');
const { default: Notification } = await import('../models/Notification.js');
const { default: UserNotification } = await import('../models/UserNotification.js');
const { default: push } = await import('../services/pushNotificationService.js');
const { sendDueBroadcasts, sendStoredNotification } = await import('../services/broadcastService.js');

let sent = [];
let mails = [];
push.isInitialized = true;
push.admin = {
  messaging: () => ({
    sendEachForMulticast: async (message) => {
      sent.push(message);
      return { responses: message.tokens.map(() => ({ success: true })), failureCount: 0, successCount: message.tokens.length };
    },
  }),
};
axios.post = async (_url, body) => {
  mails.push(body);
  return { data: { messageId: 'stand-in' } };
};

const app = express();
app.use(express.json());
app.use('/admin', adminRoutes);

let mongo; let auth; let people;
const DAY = 86400000;
const make = (name, role, extra = {}) => {
  make.n = (make.n || 0) + 1;
  return User.create({
    name, role, email: `${name.toLowerCase()}@example.test`, phone: `98000000${String(make.n).padStart(2, '0')}`, password: 'Password@1',
    fcmTokens: [{ token: `token-${name}`, deviceInfo: { platform: 'android' } }], ...extra,
  });
};
const tokens = () => sent.flatMap((message) => message.tokens).sort();
const post = (path, body = {}) => request(app).post(`/admin${path}`).set('Authorization', auth).send(body);
const get = (path) => request(app).get(`/admin${path}`).set('Authorization', auth);

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('broadcasts'));
  const admin = await make('Boss', 'admin', { fcmTokens: [] });
  auth = `Bearer ${signToken(admin._id, 'admin')}`;
  people = {
    fresh: await make('Fresh', 'user', { city: 'Lucknow' }),
    old: await make('Old', 'user', { city: ' lucknow ' }),
    far: await make('Far', 'user', { city: 'Delhi' }),
    quiet: await make('Quiet', 'user', { fcmTokens: [] }),
    vendor: await make('Vendor', 'vendor'),
    rider: await make('Rider', 'rider'),
    blocked: await make('Blocked', 'rider', { isBlocked: true }),
  };
  await User.collection.updateMany(
    { _id: { $in: [people.old._id, people.far._id] } },
    { $set: { createdAt: new Date(Date.now() - 90 * DAY) } }
  );
});
beforeEach(async () => {
  sent = []; mails = [];
  await Promise.all([Notification.deleteMany(), UserNotification.deleteMany(), Campaign.deleteMany()]);
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });

const note = (extra) => ({ title: 'Hello', message: 'There', type: 'Promotional', ...extra });

test('Send reaches phones and records the real numbers', async () => {
  const res = await post('/notifications', note({ audience: 'CUSTOMERS', status: 'sent' }));
  assert.equal(res.status, 201);
  assert.deepEqual(tokens(), ['token-Far', 'token-Fresh', 'token-Old']);
  assert.equal(res.body.data.notification.status, 'sent');
  assert.equal(res.body.data.notification.targetCount, 4);
  assert.equal(res.body.data.notification.sentCount, 3);
  assert.equal(await UserNotification.countDocuments(), 4, 'also in the list of someone with no phone registered');
});

test('Everyone means customers, restaurants and partners, but not staff or blocked partners', async () => {
  await post('/notifications', note({ audience: 'ALL', status: 'sent' }));
  assert.deepEqual(tokens(), ['token-Far', 'token-Fresh', 'token-Old', 'token-Rider', 'token-Vendor']);
  assert.equal(await UserNotification.countDocuments({ userId: people.rider._id }), 0, 'a partner reads the admin record itself');
});

test('New and existing customers are told apart', async () => {
  await post('/notifications', note({ audience: 'New customers', status: 'sent' }));
  assert.deepEqual(tokens(), ['token-Fresh']);
  sent = [];
  await post('/notifications', note({ audience: 'Existing customers', status: 'sent' }));
  assert.deepEqual(tokens(), ['token-Far', 'token-Old']);
});

test('A draft sends nothing until it is sent, and then only once', async () => {
  const made = await post('/notifications', note({ audience: 'RIDERS', status: 'draft' }));
  assert.equal(sent.length, 0);
  const id = made.body.data.notification._id;
  const send = () => request(app).patch(`/admin/notifications/${id}/send`).set('Authorization', auth);
  const first = await send();
  assert.equal(first.body.data.notification.status, 'sent');
  await send();
  await Promise.all([sendStoredNotification(id), sendStoredNotification(id)]);
  assert.deepEqual(tokens(), ['token-Rider']);
});

test('A scheduled message waits for its time; one long overdue is not sent', async () => {
  const past = await post('/notifications', note({ audience: 'RIDERS', status: 'scheduled', scheduledFor: new Date(Date.now() - 1000) }));
  assert.equal(past.status, 400);
  const res = await post('/notifications', note({ audience: 'RIDERS', status: 'scheduled', scheduledFor: new Date(Date.now() + DAY / 2) }));
  assert.equal(res.body.data.notification.status, 'scheduled');
  await sendDueBroadcasts();
  assert.equal(sent.length, 0);
  await sendDueBroadcasts(new Date(Date.now() + 3 * DAY));
  assert.equal(sent.length, 0, 'three days late');
  await sendDueBroadcasts(new Date(Date.now() + DAY / 2 + 60000));
  assert.deepEqual(tokens(), ['token-Rider']);
});

test('The list filters by status, audience and words, and counts opens', async () => {
  await post('/notifications', note({ audience: 'CUSTOMERS', status: 'sent' }));
  await post('/notifications', note({ title: 'Later', audience: 'RIDERS', status: 'draft' }));
  await UserNotification.updateOne({ userId: people.old._id }, { read: true });
  const names = async (query) => (await get(`/notifications?${query}`)).body.data.notifications.map((n) => n.title);
  assert.deepEqual(await names('status=draft'), ['Later']);
  assert.deepEqual(await names('audience=customers'), ['Hello']);
  assert.deepEqual(await names('search=lat'), ['Later']);
  const [row] = (await get('/notifications?status=sent')).body.data.notifications;
  assert.deepEqual([row.audience, row.status, row.sentCount, row.readCount], ['customers', 'sent', 3, 1]);
});

const campaign = (extra) => ({
  name: `Campaign ${Math.random()}`, campaignType: 'PUSH_NOTIFICATION', status: 'ACTIVE',
  content: { title: 'Sale', message: 'Today' }, targeting: { userRoles: ['CUSTOMER'] }, schedule: { type: 'IMMEDIATE' }, ...extra,
});

test('Publishing a push campaign sends it to the city chosen and finishes it', async () => {
  const res = await post('/campaigns', campaign({ targeting: { userRoles: ['CUSTOMER'], cities: ['Lucknow'] } }));
  assert.equal(res.status, 201);
  assert.deepEqual(tokens(), ['token-Fresh', 'token-Old']);
  const saved = await Campaign.findOne();
  assert.equal(saved.status, 'COMPLETED');
  assert.deepEqual([saved.metrics.targetCount, saved.metrics.sentCount, saved.metrics.failedCount], [2, 2, 0]);
  assert.equal(saved.deliveryLogs.length, 2);
});

test('Campaign rules: new customers, past buyers and a coupon already used', async () => {
  await Order.collection.insertOne({ userId: people.far._id, status: 'Delivered', createdAt: new Date() });
  await Coupon.collection.insertOne({ code: 'USED10', redemptionHistory: [{ userId: people.fresh._id }] });
  await post('/campaigns', campaign({ targeting: { userTypes: ['new'] } }));
  assert.deepEqual(tokens(), ['token-Fresh']);
  sent = [];
  await post('/campaigns', campaign({ targeting: { orderHistory: { minOrders: 1 } } }));
  assert.deepEqual(tokens(), ['token-Far']);
  sent = [];
  await post('/campaigns', campaign({ targeting: { orderHistory: { maxOrders: 0 }, excludeCouponCode: 'used10' } }));
  assert.deepEqual(tokens(), ['token-Old']);
});

test('An email campaign writes to addresses, and its text cannot carry HTML', async () => {
  await post('/campaigns', campaign({ campaignType: 'EMAIL', content: { title: 'Sale', message: '<b>x</b>' }, targeting: { cities: ['Delhi'] } }));
  assert.equal(sent.length, 0);
  assert.deepEqual(mails.map((mail) => mail.to[0].email), ['far@example.test']);
  assert.ok(mails[0].htmlContent.includes('&lt;b&gt;x&lt;/b&gt;'));
});

test('A scheduled campaign goes out at its time; a banner campaign cannot be sent', async () => {
  const when = new Date(Date.now() + DAY / 2);
  await post('/campaigns', campaign({ status: 'SCHEDULED', schedule: { type: 'SCHEDULED', scheduledAt: when } }));
  await sendDueBroadcasts();
  assert.equal(sent.length, 0);
  await sendDueBroadcasts(new Date(when.getTime() + 1000));
  assert.equal(sent.length, 3);
  const banner = await post('/campaigns', campaign({ campaignType: 'BANNER' }));
  assert.equal(banner.status, 400);
});

test('Pause, resume, send and cancel work from the console', async () => {
  const when = new Date(Date.now() + DAY / 2);
  await post('/campaigns', campaign({ status: 'SCHEDULED', schedule: { type: 'SCHEDULED', scheduledAt: when } }));
  const { _id } = await Campaign.findOne();
  const status = async (step) => (await post(`/campaigns/${_id}/${step}`)).body.data?.campaign?.status;
  assert.equal(await status('pause'), 'PAUSED');
  await sendDueBroadcasts(new Date(when.getTime() + 1000));
  assert.equal(sent.length, 0, 'paused');
  assert.equal(await status('resume'), 'SCHEDULED');
  assert.equal(await status('activate'), 'COMPLETED');
  assert.equal(sent.length, 3);
  assert.equal((await post(`/campaigns/${_id}/activate`)).status, 400);
  assert.equal((await post(`/campaigns/${_id}/cancel`)).status, 400);
  const list = (await get('/campaigns?status=completed')).body.data.campaigns;
  assert.equal(list.length, 1);
});
