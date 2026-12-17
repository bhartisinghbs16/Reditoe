/**
 * Coupons issued to particular customers.
 *
 * A coupon with `assignedUsers` belongs to those customers only: nobody else
 * sees it in the app, and nobody else can redeem it. This is how the admin or
 * a vendor hands a customer a coupon of their own - a goodwill gesture, or a
 * coupon given in place of a refund. An empty list is an ordinary coupon.
 */
import mongoose from 'mongoose';
import User from '../models/User.js';

/** The entries the console sends: an array, or one string split on commas, spaces or lines. */
const entriesOf = (value) => {
  const list = Array.isArray(value) ? value : String(value ?? '').split(/[\s,;]+/);
  return [...new Set(list.map((entry) => String(entry ?? '').trim()).filter(Boolean))];
};

/**
 * Turns phone numbers, email addresses or account ids into customer ids.
 *
 * Returns `{ ids, missing }`; `missing` lists the entries that matched no
 * customer, so the form can say which one was mistyped instead of quietly
 * issuing the coupon to fewer people than intended. A phone number matches
 * on its last ten digits, so +91 and spaces make no difference.
 */
export const resolveCustomers = async (value) => {
  const ids = [];
  const missing = [];
  for (const entry of entriesOf(value)) {
    let user = null;
    if (mongoose.Types.ObjectId.isValid(entry) && /^[a-f0-9]{24}$/i.test(entry)) {
      user = await User.findOne({ _id: entry, role: 'user' }).select('_id');
    } else if (entry.includes('@')) {
      user = await User.findOne({ email: entry.toLowerCase(), role: 'user' }).select('_id');
    } else {
      const digits = entry.replace(/\D/g, '').slice(-10);
      if (digits.length === 10) {
        user = await User.findOne({
          phone: { $regex: `${digits}$` },
          role: 'user',
          deletedAt: null,
        }).select('_id');
      }
    }
    if (user) ids.push(user._id);
    else missing.push(entry);
  }
  return { ids: [...new Set(ids.map(String))].map((id) => new mongoose.Types.ObjectId(id)), missing };
};

/** True when the coupon is open to everyone or issued to this customer. */
export const couponIsForUser = (coupon, userId) => {
  const assigned = coupon?.assignedUsers ?? [];
  if (assigned.length === 0) return true;
  if (!userId) return false;
  return assigned.some((id) => String(id?._id ?? id) === String(userId));
};

/**
 * The part of a coupon query that decides who may see it: public coupons
 * meant for everyone, plus any issued to this customer whether or not they
 * are marked public.
 */
export const visibleToClause = (userId) => {
  const forEveryone = {
    isPublic: true,
    $or: [{ assignedUsers: { $exists: false } }, { assignedUsers: { $size: 0 } }],
  };
  return userId ? { $or: [forEveryone, { assignedUsers: userId }] } : forEveryone;
};
