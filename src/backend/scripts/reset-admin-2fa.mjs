/**
 * Lets an admin who has lost both their phone and their recovery codes set up
 * two-step sign-in again.
 *
 *   node scripts/reset-admin-2fa.mjs owner@example.com            # look only; changes nothing
 *   node scripts/reset-admin-2fa.mjs owner@example.com --apply    # reset it
 *
 * Another Super Admin can do the same from Users & roles, and that is the
 * ordinary way. This is for when there is nobody else: a console with one
 * owner has no second person to ask.
 *
 * It reads MONGODB_URI from the environment, or from backend/.env. THAT FILE
 * POINTS AT THE LIVE DATABASE, so the default is a dry run. The password is
 * not touched: they still need it, and then set up a phone at sign-in.
 */
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import User from '../models/User.js';

dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env') });

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const email = String(args.find((arg) => arg.includes('@')) ?? '').trim().toLowerCase();

if (!email || !process.env.MONGODB_URI) {
  console.error(
    'Usage: node scripts/reset-admin-2fa.mjs <admin email> [--apply]\n' +
      'MONGODB_URI must be set (backend/.env is read automatically).'
  );
  process.exit(1);
}

// Never print the connection string back: it carries the password.
const host = process.env.MONGODB_URI.replace(/^[^@]*@/, '').split(/[/?]/)[0];
console.log(`${apply ? 'APPLYING' : 'Dry run'} against ${host}\n`);

await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });

try {
  const user = await User.findOne({ email, role: 'admin' });
  if (!user) {
    console.error(`No admin account has the address ${email}.`);
    process.exitCode = 1;
  } else {
    console.log(`Account   ${user.name} <${user.email}>  two-step sign-in=${user.twoFactor?.enabled ? 'on' : 'not set up'}`);
    if (!user.twoFactor?.enabled) {
      console.log('Nothing to reset: they will be asked to set it up at their next sign-in.');
    } else if (!apply) {
      console.log('Would clear it, so their next sign-in sets up a new phone. Add --apply to do it.');
    } else {
      await User.updateOne(
        { _id: user._id },
        {
          $set: { 'twoFactor.enabled': false, 'twoFactor.enrolledAt': null, 'twoFactor.recoveryCodes': [] },
          $unset: { 'twoFactor.secret': '', 'twoFactor.pending': '' },
        }
      );
      console.log('Done. Their next sign-in, with the same password, sets up a new phone.');
    }
  }
} finally {
  await mongoose.disconnect();
}
