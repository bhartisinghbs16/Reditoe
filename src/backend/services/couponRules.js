/**
 * What the vendor app and the admin console agree on about a coupon.
 *
 * Both create coupons, and each had its own copy of these rules. The copies
 * agreed with each other but not with the model: the forms call a rupee
 * discount "fixed" and the model only knows "flat", so every "Rs off" offer
 * was refused with a database message.
 */
import Coupon from '../models/Coupon.js';
import Order from '../models/Order.js';

/** India has one time zone and no daylight saving. */
const IST_OFFSET = '+05:30';
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** The discount type as the model spells it. */
export const normaliseCouponType = (value) => {
  const type = String(value ?? '').trim().toLowerCase();
  if (['fixed', 'amount', 'flat_discount'].includes(type)) return 'flat';
  if (type === 'percent') return 'percentage';
  return type;
};

/**
 * A date with no time on it means that whole day in India.
 *
 * Read as UTC midnight, "expires on 25 December" ended the coupon at 5:30 that
 * morning, before anyone had ordered lunch.
 */
export const couponDate = (value, edge = 'end') => {
  if (!value) return undefined;
  if (typeof value === 'string' && DATE_ONLY.test(value.trim())) {
    const clock = edge === 'end' ? 'T23:59:59.999' : 'T00:00:00.000';
    return new Date(`${value.trim()}${clock}${IST_OFFSET}`);
  }
  return new Date(value);
};

/**
 * Who a coupon is for, as the admin chose it.
 *
 *   all          every customer at every restaurant
 *   all_vendors  every restaurant takes it; shown to every vendor
 *   all_users    every customer has it; not listed in the vendor app
 *   others       only the restaurants and/or customers picked
 */
export const COUPON_AUDIENCES = ['all', 'all_vendors', 'all_users', 'others'];

/** Why these terms cannot be a coupon, in words for the person typing. */
export const couponTermsProblem = ({ type, discountValue, endDate, startDate }) => {
  if (!['flat', 'percentage', 'bogo'].includes(type)) return 'Choose a percentage or an amount off.';
  if (type !== 'bogo' && !(Number(discountValue) > 0)) return 'The discount must be more than zero.';
  if (type === 'percentage' && Number(discountValue) > 100) {
    return 'A percentage discount cannot be more than 100.';
  }
  if (!endDate || Number.isNaN(new Date(endDate).getTime())) return 'Enter a valid expiry date.';
  if (startDate && Number.isNaN(new Date(startDate).getTime())) return 'Enter a valid start date.';
  if (startDate && new Date(startDate) > new Date(endDate)) {
    return 'The expiry date must be after the start date.';
  }
  return null;
};

/** One shape for both apps, whichever names their screens use. */
export const mapCouponResponse = (coupon) => {
  if (!coupon) return coupon;
  const data = typeof coupon.toObject === 'function' ? coupon.toObject() : { ...coupon };
  return {
    ...data,
    title: data.name,
    discountType: data.type,
    minOrderAmount: data.minOrderValue,
    maxDiscountAmount: data.maxDiscount,
    expiryDate: data.endDate,
    validFrom: data.startDate,
    validTill: data.endDate,
    audience: couponAudience(data),
  };
};

/** The audience on record, or worked out for a coupon older than the field. */
export const couponAudience = (coupon) => {
  if (coupon?.audience) return coupon.audience;
  const picked =
    (coupon?.assignedUsers?.length ?? 0) > 0 ||
    (coupon?.isGlobal === false && (coupon?.applicableRestaurants?.length ?? 0) > 0);
  return picked ? 'others' : 'all';
};

/**
 * Whether a vendor may change a coupon, rather than only see it.
 *
 * One the admin made for several restaurants, or picked this restaurant for,
 * is the admin's: a vendor deleting it would take it from everyone else.
 */
export const vendorOwnsCoupon = (coupon, restaurantId, userId) => {
  if (userId && String(coupon?.createdBy) === String(userId)) return true;
  const restaurants = coupon?.applicableRestaurants ?? [];
  return (
    !coupon?.audience &&
    restaurants.length === 1 &&
    String(restaurants[0]?._id ?? restaurants[0]) === String(restaurantId)
  );
};

/** Turns a failed save into the status and sentence the form should show. */
export const couponSaveError = (error, fallback) => {
  if (error?.code === 11000) return { status: 400, message: 'Coupon code already exists' };
  if (error?.name === 'ValidationError' || error?.name === 'CastError') {
    const first = Object.values(error.errors ?? {})[0];
    return { status: 400, message: first?.message || error.message };
  }
  return { status: 500, message: error?.message || fallback };
};

/** True once every use a coupon allows has been taken, by anyone or by this customer. */
export const couponIsSpent = (coupon, userId) => {
  if (coupon.usageLimit && Number(coupon.usedCount || 0) >= coupon.usageLimit) return true;
  if (!coupon.perUserLimit || !userId) return false;
  const mine = (coupon.redemptionHistory ?? []).filter(
    (entry) => String(entry.userId) === String(userId)
  ).length;
  return mine >= coupon.perUserLimit;
};

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Which day it is in India, 0 for Sunday. */
const indianDay = (now) => new Date(now.getTime() + 330 * 60_000).getUTCDay();

export const hasOrderedBefore = async (userId) =>
  Boolean(
    await Order.exists({ userId, status: { $nin: ['Cancelled', 'Payment Pending'] } })
  );

/**
 * Why this customer cannot use the coupon today, or null when they can: the
 * days it is limited to, and whether it is only for a first order.
 */
export const couponTimingProblem = async (coupon, userId, now = new Date()) => {
  const days = coupon.activeDays ?? [];
  if (days.length > 0 && !days.includes(indianDay(now))) {
    const names = [...days].sort().map((day) => DAY_NAMES[day]);
    return `This coupon works only on ${names.join(', ')}`;
  }
  if (coupon.firstOrderOnly && userId && (await hasOrderedBefore(userId))) {
    return 'This coupon is only for your first order';
  }
  return null;
};

export const couponCodeTaken = async (code) =>
  Boolean(await Coupon.exists({ code: String(code).toUpperCase().trim() }));
