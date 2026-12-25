/**
 * The buttons on the admin's lists: each one does what it says, and the money
 * ones cannot pay the same thing twice.
 *
 *     node --test tests/admin-actions.test.mjs
 */
import { test, before, after } from 'node:test';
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
const { default: adminRoutes } = await import('../routes/admin/index.js');
const { default: activityLogRoutes } = await import('../routes/activityLogRoutes.js');
const model = async (name) => (await import(`../models/${name}.js`)).default;
const User = await model('User');
const Order = await model('Order');
const Restaurant = await model('Restaurant');
const FoodItem = await model('FoodItem');
const Refund = await model('Refund');
const Review = await model('Review');
const Payout = await model('Payout');
const VendorWithdrawal = await model('VendorWithdrawal');
const RiderWithdrawal = await model('RiderWithdrawal');
const Wallet = await model('Wallet');
const ActivityLog = await model('ActivityLog');
const Role = await model('Role');

const app = express();
app.use(express.json());
app.use('/api/admin', adminRoutes);
app.use('/activity-logs', activityLogRoutes);

let mongo; let admin; let customer; let vendor; let rider; let shop; let bearer;
const call = (method, path, body) => {
  const req = request(app)[method](path.startsWith('/activity') ? path : `/api/admin${path}`).set('Authorization', bearer);
  return body ? req.send(body) : req;
};
const ok = (res) => { assert.ok(res.status < 300, `${res.status} ${JSON.stringify(res.body)}`); return res.body; };
const no = (res, pattern) => { assert.equal(res.status, 400, JSON.stringify(res.body)); assert.match(res.body.message, pattern); };

let n = 0;
const order = (extra = {}) => {
  n += 1;
  return Order.collection.insertOne({
    orderNumber: `RI-TEST-${n}`, userId: customer._id, restaurantId: shop._id, status: 'Delivered',
    paymentMethod: 'cod', paymentStatus: 'paid', subtotal: 1000, total: 1060, items: [], timeline: [],
    createdAt: new Date('2026-12-10T10:00:00Z'), updatedAt: new Date(), ...extra,
  }).then((r) => Order.findById(r.insertedId).lean());
};

before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('actions'));
  const person = (name, role, phone) => User.create({ name, role, phone, email: `${name}@example.test`, password: 'Password@1' });
  admin = await person('boss', 'admin', '9800000001');
  customer = await person('asha', 'user', '9800000002');
  vendor = await person('owner', 'vendor', '9800000003');
  rider = await person('ravi', 'rider', '9800000005');
  bearer = `Bearer ${signToken(admin._id, 'admin')}`;
  shop = await Restaurant.create({
    name: 'Kitchen (Main)', owner: vendor._id, phone: '9800000004', email: 'kitchen@example.test', cuisine: ['Indian'], categories: ['Thai'],
    address: { street: 'A', city: 'Lucknow', state: 'UP', pincode: '226001', coordinates: { latitude: 26.85, longitude: 80.95 } },
    bankDetails: { accountHolderName: 'Owner', accountNumber: '1234567890', ifsc: 'HDFC0000001', bankName: 'HDFC' },
    isActive: true, isEnabled: true, isOpen: true, isOnline: true, status: 'approved', kycStatus: 'approved', approvalStatus: 'approved',
  });
});
after(async () => { await mongoose.disconnect(); await mongo.stop(); });

test('A settlement uses delivered orders once, and is never paid twice', async () => {
  await order();
  await order({ status: 'Cancelled' });
  const period = { restaurantId: String(shop._id), startDate: '2026-12-10', endDate: '2026-12-10' };
  const made = ok(await call('post', '/vendor-settlements/generate', period)).data.settlement;
  assert.equal(made.summary.totalOrders, 1, 'the cancelled order is not owed');
  assert.equal(made.bankDetails.accountNumber, '1234567890');
  no(await call('post', '/vendor-settlements/generate', { ...period, startDate: '2026-12-09' }), /still waiting to be settled/);

  // Turned down, its orders can be settled again.
  ok(await call('patch', `/vendor-settlements/${made._id}/reject`, { failureReason: 'Wrong dates' }));
  const again = ok(await call('post', '/vendor-settlements/generate', { ...period, startDate: '2026-12-09' })).data.settlement;
  no(await call('patch', `/vendor-settlements/${again._id}/process`, { transactionId: 'U1' }), /Only approved/);
  ok(await call('patch', `/vendor-settlements/${again._id}/approve`, {}));

  // The restaurant asks for part of it in the app, so it cannot be sent whole here.
  const bank = { accountHolderName: 'Owner', accountNumber: '1234567890', ifsc: 'HDFC0000001', bankName: 'HDFC' };
  const asked = await VendorWithdrawal.create({ withdrawalId: 'WD-1', vendorId: vendor._id, restaurantId: shop._id, amount: 100, bankDetailsSnapshot: bank, status: 'pending' });
  no(await call('patch', `/vendor-settlements/${again._id}/process`, { transactionId: 'U1' }), /already asked/);

  ok(await call('patch', `/vendor-withdrawals/${asked._id}/reject`, { rejectionReason: 'Paid with the settlement' }));
  ok(await call('patch', `/vendor-settlements/${again._id}/process`, { transactionId: 'U1', utrNumber: 'U1', paymentMethod: 'bank_transfer' }));
  const sent = await Payout.find().lean();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].status, 'completed');
  assert.equal(sent[0].netAmount, again.summary.finalAmount);
  const listed = ok(await call('get', '/vendor-settlements?status=paid')).data.settlements;
  assert.equal(listed[0].netAmount, again.summary.finalAmount);
});

test('Withdrawals go approve, then paid, and are found by name', async () => {
  const bank = { accountHolderName: 'Ravi', accountNumber: '1234567890', ifsc: 'HDFC0000001', ifscCode: 'HDFC0000001', bankName: 'HDFC', accountType: 'savings', branchName: 'Main' };
  await RiderWithdrawal.collection.insertOne({ withdrawalId: 'WDR1', riderId: rider._id, amount: 300, bankDetails: bank, status: 'pending', createdAt: new Date(), updatedAt: new Date() });
  const [row] = ok(await call('get', '/rider-withdrawals?search=ravi')).data.withdrawals;
  assert.equal(row.rider.name, 'ravi');
  assert.equal(ok(await call('get', '/rider-withdrawals?search=nobody')).data.withdrawals.length, 0);
  assert.equal((await call('patch', `/rider-withdrawals/${row._id}/process`, { transactionReference: 'X' })).status, 400);
  ok(await call('patch', `/rider-withdrawals/${row._id}/approve`, {}));
  ok(await call('patch', `/rider-withdrawals/${row._id}/process`, { transactionReference: 'UTR9' }));
  assert.equal(ok(await call('get', '/rider-withdrawals?status=processed')).data.withdrawals[0].transactionReference, 'UTR9');
});

test('A cash order is refunded to the wallet, once', async () => {
  const o = await order();
  const refund = await Refund.create({ refundId: 'RF-1', orderId: o._id, userId: customer._id, restaurantId: shop._id, refundAmount: 250, refundReason: 'food_quality', refundMethod: 'original_payment', status: 'pending', refundType: 'partial', originalPaymentMethod: 'cod' });
  const [row] = ok(await call('get', '/refunds?search=RF-1')).data.refunds;
  assert.equal(row.amount, 250);
  assert.equal(row.paidOnline, false);
  ok(await call('get', `/refunds/${refund._id}`));
  ok(await call('patch', `/refunds/${refund._id}/approve`, { refundMethod: 'wallet' }));
  assert.equal((await Wallet.findOne({ userId: customer._id }).lean()).balance, 250);
  assert.ok((await call('patch', `/refunds/${refund._id}/approve`, { refundMethod: 'wallet' })).status >= 400);
  assert.equal((await Wallet.findOne({ userId: customer._id }).lean()).balance, 250);
});

test('A dispute is opened by order number, reviewed and resolved', async () => {
  const o = await order();
  const made = ok(await call('post', '/disputes/create', { orderNumber: o.orderNumber, disputeType: 'order_quality', title: 'Two items missing', description: 'One biryani came', priority: 'medium' })).data.dispute;
  assert.ok(made.disputeId);
  ok(await call('patch', `/disputes/${made._id}/status`, { status: 'under_review' }));
  ok(await call('patch', `/disputes/${made._id}/resolve`, { decision: 'favor_customer', description: 'Refunded', refundAmount: 120 }));
  const [row] = ok(await call('get', `/disputes?search=${o.orderNumber}`)).data.disputes;
  assert.equal(row.status, 'resolved');
  assert.equal(row.resolution.refundAmount, 120);
});

test('Tasks are added, changed, finished and deleted', async () => {
  ok(await call('post', '/tasks', { title: 'Call them', description: 'Invoice', priority: 'high', dueDate: '2026-12-30' }));
  const [task] = ok(await call('get', '/tasks?priority=high')).data;
  ok(await call('put', `/tasks/${task._id}`, { title: 'Call again', description: 'Invoice', priority: 'low', dueDate: '2026-12-30' }));
  ok(await call('put', `/tasks/${task._id}/complete`, {}));
  assert.equal(ok(await call('get', '/tasks?status=completed&search=again')).total, 1);
  ok(await call('delete', `/tasks/${task._id}`));
  assert.equal(ok(await call('get', '/tasks')).total, 0);
});

test('A review shows in the app only once approved, and keeps its reply', async () => {
  const o = await order();
  const review = await Review.create({ userId: customer._id, restaurantId: shop._id, orderId: o._id, rating: 4, title: 'Good', comment: 'Tasty (hot)' });
  assert.equal(review.status, 'pending');
  ok(await call('patch', `/reviews/${review._id}/status`, { status: 'approved' }));
  assert.equal((await Review.findById(review._id)).isPublic, true);
  ok(await call('post', `/reviews/${review._id}/response`, { text: 'Thank you' }));
  const { data } = ok(await call('get', `/reviews?status=approved&search=${encodeURIComponent('Tasty (hot)')}`));
  assert.equal(data[0].response.text, 'Thank you');
  assert.equal((await call('patch', `/reviews/${review._id}/status`, { status: 'nonsense' })).status, 400);
});

test('A dish keeps its type, tags, photo and cuisine', async () => {
  const body = { restaurantId: String(shop._id), name: 'Chicken combo', category: 'Main', cuisine: 'Awadhi', foodType: 'non-veg', tags: ['spicy'], image: 'https://example.test/a.jpg', price: 200, isAvailable: true };
  ok(await call('post', '/menu-items', body));
  const [dish] = ok(await call('get', '/menu-items?type=combo&diet=nonveg')).data.menuItems;
  assert.deepEqual([dish.foodType, dish.isVeg, dish.tags, dish.cuisine, dish.image], ['non-veg', false, ['spicy'], 'Awadhi', body.image]);
  ok(await call('put', `/menu-items/${dish._id}`, { foodType: 'egg', image: '' }));
  const saved = await FoodItem.findById(dish._id).lean();
  assert.equal(saved.foodType, 'egg');
  assert.ok(!saved.image);
  const names = ok(await call('get', '/restaurants/cuisines')).data.cuisines;
  assert.deepEqual(names.map((c) => [c.name, c.restaurantCount, c.itemCount]), [['Awadhi', 0, 1], ['Thai', 1, 0]]);
});

test("Staff notes on a customer are saved, and are left out of the customer's own data", async () => {
  ok(await call('patch', `/users/${customer._id}`, { adminNotes: 'Call first' }));
  assert.equal(ok(await call('get', `/users/${customer._id}`)).data.user.adminNotes, 'Call first');
  assert.equal((await User.findById(customer._id).lean()).adminNotes, undefined);
});

test('Partner earnings add up across fees, withdrawals and status', async () => {
  const { data, total } = ok(await call('get', '/riders/finance?search=ravi'));
  assert.equal(total, 1);
  assert.equal(data.partners[0].paidOut, 300);
});

test('A role somebody holds cannot be deleted; an unused one can, and its name is free again', async () => {
  const make = () => call('post', '/rbac/roles', { name: 'packers', displayName: 'Packers', level: 5, permissions: [] });
  ok(await make());
  const role = await Role.findOne({ name: 'packers' });
  await User.updateOne({ _id: admin._id }, { rbacRole: role._id });
  const held = await User.countDocuments({ rbacRole: role._id });
  assert.equal(held, 1);
  const second = await User.create({ name: 'chief', role: 'admin', phone: '9800000009', email: 'chief@example.test', password: 'Password@1' });
  const chief = `Bearer ${signToken(second._id, 'admin')}`;
  const remove = () => request(app).delete(`/api/admin/rbac/roles/${role._id}`).set('Authorization', chief);
  no(await remove(), /1 person has this role/);
  await User.updateOne({ _id: admin._id }, { $unset: { rbacRole: 1 } });
  ok(await remove());
  ok(await make());
});

test('The activity log can be filtered and reads in plain words', async () => {
  await ActivityLog.create([
    { userId: admin._id, actionType: 'admin_action', description: `PATCH /api/admin/orders/${shop._id}/status`, severity: 'low' },
    { userId: admin._id, actionType: 'admin_login', description: 'Signed in', severity: 'low' },
  ]);
  const only = async (query) => ok(await call('get', `/activity-logs?${query}`));
  const orders = await only('module=orders&action=update&search=boss');
  const line = orders.data.find((row) => row.description.includes('orders · status'));
  assert.ok(line, JSON.stringify(orders.data.map((r) => r.description)));
  assert.equal(line.module, 'orders');
  assert.ok((await only('action=login')).data.every((row) => row.action === 'login'));
  assert.equal((await only('search=%28%5B')).total, 0);
});

test('An offer keeps its days and first-order rule, and they decide who can use it', async () => {
  const { couponTimingProblem } = await import('../services/couponRules.js');
  const Coupon = await model('Coupon');
  ok(await call('post', '/coupons', {
    code: 'MONDAY1', title: 'Monday', discountType: 'percentage', discountValue: 10, expiryDate: '2027-01-31',
    activeDays: [1], firstOrderOnly: true,
  }));
  const coupon = await Coupon.findOne({ code: 'MONDAY1' }).lean();
  assert.deepEqual([...coupon.activeDays], [1]);
  const monday = new Date('2026-12-28T06:00:00Z');
  // Late on Sunday by the server's clock, already Monday in India.
  const newMonday = new Date('2026-12-27T19:00:00Z');
  const fresh = new mongoose.Types.ObjectId();
  assert.equal(await couponTimingProblem(coupon, fresh, monday), null);
  assert.equal(await couponTimingProblem(coupon, fresh, newMonday), null);
  assert.match(await couponTimingProblem(coupon, fresh, new Date('2026-12-29T06:00:00Z')), /only on Monday/);
  await order();
  assert.match(await couponTimingProblem(coupon, customer._id, monday), /first order/);
});

test('A message to one restaurant or partner reaches only them', async () => {
  const UserNotification = await model('UserNotification');
  await UserNotification.deleteMany({});
  const { notification } = ok(await call('post', '/notifications/person', { restaurantId: String(shop._id), title: 'Papers', message: 'Send your licence' })).data;
  assert.equal(notification.recipientName, 'Kitchen (Main)');
  assert.equal(notification.status, 'sent');
  ok(await call('post', '/notifications/person', { userId: String(rider._id), title: 'Bike', message: 'Update it' }));
  const saved = await UserNotification.find().lean();
  assert.deepEqual(saved.map((row) => [String(row.userId), row.title]).sort(), [[String(vendor._id), 'Papers'], [String(rider._id), 'Bike']].sort());
  assert.equal((await call('post', '/notifications/person', { userId: String(rider._id), title: ' ', message: 'x' })).status, 400);
});

test('An order says which steps come next', async () => {
  const o = await order({ status: 'Ready' });
  assert.deepEqual(ok(await call('get', `/orders/${o._id}`)).data.order.nextStatuses, ['OnWay', 'Cancelled']);
  assert.ok(ok(await call('get', `/orders?userId=${customer._id}`)).data.orders.length > 0);
  assert.equal(ok(await call('get', `/orders?userId=${vendor._id}`)).data.orders.length, 0);
});

test('An admin can change their own name and password', async () => {
  const { user } = ok(await call('put', '/auth/profile', { name: 'Boss Two', email: 'boss@example.test', phone: '9800000001' })).data;
  assert.equal(user.name, 'Boss Two');
  assert.equal((await call('post', '/auth/change-password', { currentPassword: 'Wrong@123', newPassword: 'Fresh@Pass1' })).status >= 400, true);
  ok(await call('post', '/auth/change-password', { currentPassword: 'Password@1', newPassword: 'Fresh@Pass12' }));
});
