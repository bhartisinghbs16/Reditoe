/**
 * What the rider app's screens ask the server for and could not get:
 *
 *  - saving the address and blood group on Personal Information
 *  - deleting and replacing a document
 *  - earnings for this month, last month, this week and today
 *  - the acceptance and completion rates
 *  - sending a rejected application again
 *  - the reward for referring a partner who is then approved
 *
 *     node --test tests/rider-app-check-2026-12-24.test.mjs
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

const { getRiderProfile } = await import('../controllers/riderProfileController.js');
const {
  updateRiderProfile,
  uploadRiderDocument,
  getRiderDocuments,
  deleteRiderDocument,
  getRiderStats,
} = await import('../controllers/riderController.js');
const { getRiderEarnings, earningPeriods } = await import('../controllers/riderEarningsController.js');
const { default: User } = await import('../models/User.js');
const { default: Order } = await import('../models/Order.js');
const { default: FileUpload } = await import('../models/FileUpload.js');
const { default: RiderEarning } = await import('../models/RiderEarning.js');
const { getMyApplication, resubmitMyApplication } = await import(
  '../controllers/rider/applicationController.js'
);
const { updateRiderKycStatus } = await import('../controllers/admin/adminRiderController.js');
const { default: ReferralInvite } = await import('../models/ReferralInvite.js');

let rider;
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.riderId = String(rider._id);
  next();
});
app.get('/profile', getRiderProfile);
app.get('/application', getMyApplication);
app.post('/application/resubmit', resubmitMyApplication);
app.patch('/admin/riders/:id/kyc-status', updateRiderKycStatus);
app.put('/profile', updateRiderProfile);
// `location` is what the S3 upload step leaves on the file, so nothing is stored.
app.post(
  '/documents/upload',
  (req, _res, next) => {
    req.file = {
      originalname: 'new.jpg',
      mimetype: 'image/jpeg',
      size: 10,
      key: 'k/new.jpg',
      location: 'https://files.example.test/new.jpg',
    };
    next();
  },
  uploadRiderDocument
);
app.get('/documents', getRiderDocuments);
app.delete('/documents/:documentType', deleteRiderDocument);
app.get('/stats', getRiderStats);
app.get('/earnings', getRiderEarnings);

let mongo;
before(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri('reditoe_rider_app_check_test'));
});
after(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
});

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    FileUpload.deleteMany({}),
    RiderEarning.deleteMany({}),
    Order.collection.deleteMany({}),
  ]);
  rider = await User.create({
    name: 'Ravi',
    email: 'ravi@example.test',
    phone: '+919811111111',
    role: 'rider',
    password: 'not-used-anywhere-1A!',
    kycStatus: 'approved',
    kycDocuments: { pan: 'https://files.example.test/pan.jpg', vehicleRC: 'https://files.example.test/rc.jpg' },
  });
});

describe('personal information', () => {
  test('the address, city and blood group are saved and read back', async () => {
    const saved = await request(app)
      .put('/profile')
      .send({ name: 'Ravi', bloodGroup: 'O+', address: '12 MG Road', city: 'Lucknow', state: 'UP' });
    assert.equal(saved.status, 200, saved.body.message);

    const { profile } = (await request(app).get('/profile')).body.data;
    assert.equal(profile.address, '12 MG Road');
    assert.equal(profile.city, 'Lucknow');
    assert.equal(profile.bloodGroup, 'O+');
    assert.ok(profile.createdAt, 'the joining date is sent');
  });
});

describe('documents', () => {
  const documents = async () => (await request(app).get('/documents')).body.data.documents;

  test('a deleted document is gone', async () => {
    assert.equal((await request(app).delete('/documents/pan')).status, 200);
    assert.deepEqual(Object.keys(await documents()), ['vehicleRC']);
  });

  test('a document on an approved account reads as verified, with no invented date', async () => {
    const { pan } = await documents();
    assert.equal(pan.status, 'verified');
    assert.equal(pan.uploadedAt, null);
  });

  test('a replacement waits for a new check, and the admin sees the new file', async () => {
    await User.updateOne(
      { _id: rider._id },
      {
        $set: {
          'documentRecords.vehicleRC': {
            url: 'https://files.example.test/rc.jpg', number: 'UP32', status: 'verified', verifiedAt: new Date(),
          },
        },
      }
    );
    const sent = await request(app).post('/documents/upload').send({ documentType: 'vehicleRC' });
    assert.equal(sent.status, 201, sent.body.message);

    const { vehicleRC } = await documents();
    assert.equal(vehicleRC.status, 'pending');
    assert.equal(vehicleRC.url, 'https://files.example.test/new.jpg');
    assert.equal(vehicleRC.verifiedAt, null);
    const stored = await User.findById(rider._id);
    assert.equal(stored.documentRecords.get('vehicleRC').url, 'https://files.example.test/new.jpg');
  });

  test('insurance is accepted under the name the app uses', async () => {
    assert.equal((await request(app).post('/documents/upload').send({ documentType: 'insurance' })).status, 201);
    assert.ok((await documents()).vehicleInsurance);
    assert.equal((await request(app).delete('/documents/insurance')).status, 200);
    assert.equal((await documents()).vehicleInsurance, undefined);
  });
});

describe('earnings and rates', () => {
  test('periods start at midnight in India', () => {
    // 1 January 2027, 02:00 in India, which is still 31 December in UTC.
    const periods = earningPeriods(new Date('2026-12-31T20:30:00Z'));
    assert.equal(periods.today.from.toISOString(), '2026-12-31T18:30:00.000Z');
    assert.equal(periods.month.from.toISOString(), '2026-12-31T18:30:00.000Z');
    assert.equal(periods.lastMonth.from.toISOString(), '2026-11-30T18:30:00.000Z');
    // Friday, so the week began on Monday 28 December.
    assert.equal(periods.week.from.toISOString(), '2026-12-27T18:30:00.000Z');
  });

  test('each period holds only its own earnings', async () => {
    const periods = earningPeriods();
    const row = (createdAt, deliveryFee, totalEarning, incentive = 0) => ({
      riderId: rider._id, orderId: new mongoose.Types.ObjectId(), deliveryFee, totalEarning, incentive, penalty: 0, commission: 0, status: 'earned', createdAt,
    });
    await RiderEarning.collection.insertMany([
      row(new Date(), 40, 36),
      row(new Date(), 0, 20, 20),
      row(new Date(periods.lastMonth.from.getTime() + 3_600_000), 50, 45),
      row(new Date(periods.lastMonth.from.getTime() - 3_600_000), 60, 54),
    ]);
    const { data } = (await request(app).get('/earnings')).body;
    assert.deepEqual(data.periods.today, { total: 56, incentives: 20, penalties: 0, orders: 1 });
    assert.equal(data.periods.lastMonth.total, 45);
    assert.equal(data.periods.lastMonth.orders, 1);
    assert.equal(data.summary.totalEarnings, 155);
  });

  test('acceptance and completion are counted from real orders', async () => {
    const order = (fields) => ({ createdAt: new Date(), updatedAt: new Date(), ...fields });
    await Order.collection.insertMany([
      order({ orderNumber: 'A1', riderId: rider._id, status: 'Delivered' }),
      order({ orderNumber: 'A2', riderId: rider._id, status: 'Delivered' }),
      order({ orderNumber: 'A3', riderId: rider._id, status: 'Cancelled' }),
      order({ orderNumber: 'A4', declinedRiderIds: [rider._id], status: 'Ready' }),
    ]);
    const { data } = (await request(app).get('/stats')).body;
    assert.equal(data.offeredTrips, 4);
    assert.equal(data.acceptedTrips, 3);
    assert.equal(data.cancelledTrips, 1);
    assert.equal(data.completionRate, 67);
  });
});

describe('the application', () => {
  test('a rejected partner sees why and can send it again, once', async () => {
    await User.findByIdAndUpdate(rider._id, {
      kycStatus: 'rejected',
      documentRecords: { drivingLicense: { url: 'x', status: 'rejected', note: 'Photo is blurred' } },
    });
    const seen = (await request(app).get('/application')).body.data;
    assert.equal(seen.access, 'rejected');
    assert.equal(seen.reason, 'Driving Licence: Photo is blurred');

    assert.equal((await request(app).post('/application/resubmit')).status, 200);
    const after = (await request(app).get('/application')).body.data;
    assert.equal(after.access, 'review');
    assert.equal(after.reason, null);
    assert.equal((await request(app).post('/application/resubmit')).status, 409);
  });

  test('an approved partner cannot put themselves back in the queue', async () => {
    assert.equal((await request(app).post('/application/resubmit')).status, 409);
    assert.equal((await User.findById(rider._id)).kycStatus, 'approved');
  });

  test('approving a referred partner pays the referrer once; rejecting first does not lose it', async () => {
    const referrer = await User.create({
      name: 'Asha', email: 'asha@example.test', phone: '+919822222222', role: 'rider', password: 'not-used-anywhere-1A!',
    });
    await ReferralInvite.deleteMany({});
    await ReferralInvite.create({
      referrerUserId: referrer._id, targetType: 'delivery_partner', code: 'RQA1', rewardAmount: 100,
      status: 'registered', referredEntityId: rider._id,
    });
    const decide = (kycStatus) =>
      request(app).patch(`/admin/riders/${rider._id}/kyc-status`).send({ kycStatus });
    const earned = async () => (await User.findById(referrer._id).lean()).referralEarnings || 0;

    assert.equal((await decide('rejected')).status, 200);
    assert.equal(await earned(), 0);
    assert.equal((await decide('approved')).status, 200);
    assert.equal(await earned(), 100);
    await decide('approved');
    assert.equal(await earned(), 100);
  });
});
