/**
 * Creates (or finishes) one approved delivery-partner account for phone testing.
 *
 *   node src/backend/scripts/seed-test-rider.mjs --phone 9000002900
 *   ... plus --apply to write
 *
 * Dry run by default. backend/.env POINTS AT THE LIVE DATABASE, so nothing is
 * written without --apply. It never deletes.
 *
 * - No account with that number: creates a rider, KYC approved, so the
 *   Delivery Partner app signs straight in and can go online.
 * - A rider with that number already: only marks it approved / un-blocks it
 *   (reports what it changes).
 * - Any other kind of account (customer, vendor) with that number: left alone,
 *   because one number cannot be two kinds of account.
 *
 * The sign-in code is a real SMS (MSG91), sent by the server's normal
 * /auth/send-otp flow - nothing here bypasses it.
 */
import path from 'path';
import crypto from 'crypto';
import dns from 'dns';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import User from '../models/User.js';

dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env') });

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const flag = (name) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] && !args[at + 1].startsWith('--') ? args[at + 1].trim() : undefined;
};

const phone = String(flag('phone') || '').replace(/\D/g, '').slice(-10);
const name = flag('name') || 'Test Delivery Partner';

if (!/^[6-9]\d{9}$/.test(phone) || !process.env.MONGODB_URI) {
  console.error(
    'Usage: node src/backend/scripts/seed-test-rider.mjs --phone <10-digit mobile> [--name "Full Name"] [--apply]\n' +
      'MONGODB_URI must be set (backend/.env is read automatically).'
  );
  process.exit(1);
}

const host = process.env.MONGODB_URI.replace(/^[^@]*@/, '').split(/[/?]/)[0];
console.log(`${apply ? 'APPLYING' : 'Dry run'} against ${host}\n`);

// Node on Windows often cannot make the SRV lookup a mongodb+srv:// address
// needs through the router's DNS (querySrv ECONNREFUSED). Retry via public DNS.
try {
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
} catch (error) {
  if (!/querySrv|ENOTFOUND|ECONNREFUSED/.test(String(error?.message))) throw error;
  console.log('Local DNS could not resolve the database address - retrying via 8.8.8.8 / 1.1.1.1');
  dns.setServers(['8.8.8.8', '1.1.1.1']);
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
}

try {
  const found = await User.find({ phone: { $in: [phone, `+91${phone}`, `91${phone}`] } });

  if (found.length) {
    const existing = found[0];
    if (existing.role !== 'rider') {
      console.log(`${phone} already belongs to "${existing.name}" (role ${existing.role}) - left alone.`);
      console.log('Use a different number for the delivery app, or remove that account first.');
      process.exitCode = 1;
    } else {
      const fixes = {};
      if (existing.kycStatus !== 'approved') fixes.kycStatus = 'approved';
      if (existing.isBlocked) fixes.isBlocked = false;
      if (existing.deletedAt) fixes.deletedAt = null;
      if (!existing.isProfileComplete) fixes.isProfileComplete = true;
      if (!existing.accountVerified) fixes.accountVerified = true;
      if (!existing.riderId) fixes.riderId = `RID-TEST${phone.slice(-4)}`;
      if (!existing.vehicleType) fixes.vehicleType = 'bike';

      console.log(`rider ${phone} exists: "${existing.name}" (${existing._id}), KYC ${existing.kycStatus}`);
      if (!Object.keys(fixes).length) {
        console.log('Nothing to change - it can already sign in.');
      } else {
        console.log('would set:', fixes);
        if (apply) {
          await User.updateOne({ _id: existing._id }, { $set: fixes });
          console.log('UPDATED');
        }
      }
    }
  } else {
    const record = {
      name,
      email: `test.rider.${phone}@test.reditoe.com`,
      phone,
      role: 'rider',
      // A password nobody knows: sign-in is by code only.
      password: crypto.randomBytes(24).toString('hex'),
      accountVerified: true,
      isProfileComplete: true,
      riderId: `RID-TEST${phone.slice(-4)}`,
      kycStatus: 'approved',
      vehicleType: 'bike',
      vehicleNumber: 'UP32 TS 0001',
      address: 'Madiyaon, Sitapur Road',
      city: 'Lucknow',
    };
    console.log(`rider ${phone} would be created: "${name}", KYC approved, riderId ${record.riderId}`);
    if (apply) {
      const created = await User.create(record);
      console.log(`CREATED ${created._id}`);
    }
  }

  if (!apply) console.log('\n(dry run - add --apply to write)');
} finally {
  await mongoose.disconnect();
}
