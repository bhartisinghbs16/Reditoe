import Coupon from '../../models/Coupon.js';
import mongoose from 'mongoose';
import { resolveCustomers } from '../../services/couponAssignment.js';
import {
  couponCodeTaken,
  couponDate,
  couponSaveError,
  couponTermsProblem,
  mapCouponResponse,
  normaliseCouponType,
  vendorOwnsCoupon,
} from '../../services/couponRules.js';

const toNumberOrUndefined = (value) => {
  if (value === undefined || value === null || value === '') return undefined;
  const numberValue = Number(value);
  return Number.isNaN(numberValue) ? undefined : numberValue;
};

const getUserId = (req) => req.user?._id || req.user?.id;

const getRestaurantId = (req) => req.restaurantId || req.vendorId;

/** The coupon as this vendor sees it, with whether they may change it. */
const forVendor = (coupon, req) => {
  const { redemptionHistory: _history, ...data } = mapCouponResponse(coupon);
  return { ...data, canManage: vendorOwnsCoupon(data, getRestaurantId(req), getUserId(req)) };
};

const fail = (res, status, message) => res.status(status).json({ status: 'error', message });

const buildVendorCouponPayload = (body, restaurantId, userId) => {
  const minOrderAmount = toNumberOrUndefined(body.minOrderAmount ?? body.minOrderValue);

  return {
    code: String(body.code).toUpperCase().trim(),
    name: body.name || body.description || body.code,
    description: body.description || '',
    type: normaliseCouponType(body.discountType || body.type),
    discountValue: toNumberOrUndefined(body.discountValue),
    minOrderValue: minOrderAmount || 0,
    maxDiscount: toNumberOrUndefined(body.maxDiscountAmount ?? body.maxDiscount),
    endDate: couponDate(body.expiryDate ?? body.endDate),
    usageLimit: toNumberOrUndefined(body.usageLimit),
    isActive: true,
    isGlobal: false,
    applicableRestaurants: [restaurantId],
    /**
     * A vendor's own promotion comes out of the vendor's money.
     *
     * They chose to discount their food, so they carry it - the platform did
     * not agree to fund a sale it had no part in. An admin-created promotion
     * defaults the other way.
     */
    fundedBy: 'vendor',
    createdBy: userId,
  };
};

/**
 * The customers a coupon is issued to, from the form's "Issue to" field
 * (phone numbers, emails or ids). Untouched when the field was not sent;
 * refused, naming the entry, when one matches no customer.
 */
const applyAssignment = async (body, payload) => {
  const raw = body.assignedTo ?? body.assignedUsers;
  if (raw === undefined) return null;
  const { ids, missing } = await resolveCustomers(raw);
  if (missing.length > 0) {
    return `No customer found for: ${missing.join(', ')}`;
  }
  payload.assignedUsers = ids;
  return null;
};

/** The coupon named in the URL, if this vendor may change it. Answers for itself otherwise. */
const loadOwnCoupon = async (req, res) => {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    fail(res, 400, 'Invalid coupon ID');
    return null;
  }
  const coupon = await Coupon.findById(id);
  if (!coupon) {
    fail(res, 404, 'Coupon not found');
    return null;
  }
  if (!vendorOwnsCoupon(coupon, getRestaurantId(req), getUserId(req))) {
    fail(res, 403, 'This offer was set up by Reditoe, so only Reditoe can change it.');
    return null;
  }
  return coupon;
};

// GET /api/vendor/coupons
export const getVendorCoupons = async (req, res) => {
  try {
    const restaurantId = getRestaurantId(req);

    const coupons = await Coupon.find({
      $or: [
        { applicableRestaurants: restaurantId },
        // Platform-wide ones, but not those meant for customers alone.
        {
          applicableRestaurants: { $size: 0 },
          audience: { $nin: ['all_users', 'others'] },
          'assignedUsers.0': { $exists: false },
        },
      ],
    })
      .sort({ createdAt: -1 })
      .lean();

    return res.status(200).json({
      status: 'success',
      data: { coupons: coupons.map((coupon) => forVendor(coupon, req)) },
      total: coupons.length,
    });
  } catch (error) {
    return fail(res, 500, error.message || 'Failed to fetch coupons');
  }
};

// POST /api/vendor/coupons
export const createVendorCoupon = async (req, res) => {
  try {
    const { code, discountType, type, discountValue, expiryDate, endDate } = req.body;

    if (!code || !(discountType || type) || discountValue === undefined || !(expiryDate || endDate)) {
      return fail(res, 400, 'Code, discount type, value, and expiry date are required');
    }

    if (await couponCodeTaken(code)) return fail(res, 400, 'Coupon code already exists');

    const payload = buildVendorCouponPayload(req.body, getRestaurantId(req), getUserId(req));
    const problem = couponTermsProblem(payload);
    if (problem) return fail(res, 400, problem);
    if (payload.endDate <= new Date()) return fail(res, 400, 'The expiry date has already passed.');

    const assignError = await applyAssignment(req.body, payload);
    if (assignError) return fail(res, 400, assignError);

    const coupon = await Coupon.create(payload);

    return res.status(201).json({
      status: 'success',
      message: 'Coupon created successfully',
      data: { coupon: forVendor(coupon, req) },
    });
  } catch (error) {
    const { status, message } = couponSaveError(error, 'Failed to create coupon');
    return fail(res, status, message);
  }
};

/**
 * PUT /api/vendor/coupons/:id
 *
 * Changes an offer's terms. The code stays as it is: orders already placed
 * name it. A field sent empty is cleared; one not sent is left alone.
 */
export const updateVendorCoupon = async (req, res) => {
  try {
    const coupon = await loadOwnCoupon(req, res);
    if (!coupon) return undefined;

    const { body } = req;
    const has = (...names) => names.some((name) => body[name] !== undefined);

    if (has('discountType', 'type')) coupon.type = normaliseCouponType(body.discountType || body.type);
    if (has('discountValue')) coupon.discountValue = toNumberOrUndefined(body.discountValue);
    if (has('minOrderAmount', 'minOrderValue')) {
      coupon.minOrderValue = toNumberOrUndefined(body.minOrderAmount ?? body.minOrderValue) || 0;
    }
    if (has('maxDiscountAmount', 'maxDiscount')) {
      coupon.maxDiscount = toNumberOrUndefined(body.maxDiscountAmount ?? body.maxDiscount) || undefined;
    }
    if (coupon.type !== 'percentage') coupon.maxDiscount = undefined;
    if (has('usageLimit')) coupon.usageLimit = toNumberOrUndefined(body.usageLimit) || undefined;
    if (has('description')) {
      coupon.description = body.description || '';
      coupon.name = body.name || body.description || coupon.code;
    }
    if (has('expiryDate', 'endDate')) coupon.endDate = couponDate(body.expiryDate ?? body.endDate);

    const problem = couponTermsProblem(coupon);
    if (problem) return fail(res, 400, problem);

    const changes = {};
    const assignError = await applyAssignment(body, changes);
    if (assignError) return fail(res, 400, assignError);
    if (changes.assignedUsers) coupon.assignedUsers = changes.assignedUsers;

    coupon.updatedBy = getUserId(req);
    await coupon.save();

    return res.status(200).json({
      status: 'success',
      message: 'Coupon updated successfully',
      data: { coupon: forVendor(coupon, req) },
    });
  } catch (error) {
    const { status, message } = couponSaveError(error, 'Failed to update coupon');
    return fail(res, status, message);
  }
};

// PATCH /api/vendor/coupons/:id/toggle
export const toggleVendorCoupon = async (req, res) => {
  try {
    const coupon = await loadOwnCoupon(req, res);
    if (!coupon) return undefined;

    coupon.isActive = !coupon.isActive;
    coupon.updatedBy = getUserId(req);
    await coupon.save();

    return res.status(200).json({
      status: 'success',
      message: `Coupon ${coupon.isActive ? 'activated' : 'deactivated'}`,
      data: { coupon: forVendor(coupon, req) },
    });
  } catch (error) {
    const { status, message } = couponSaveError(error, 'Failed to toggle coupon');
    return fail(res, status, message);
  }
};

// DELETE /api/vendor/coupons/:id
export const deleteVendorCoupon = async (req, res) => {
  try {
    const coupon = await loadOwnCoupon(req, res);
    if (!coupon) return undefined;
    await coupon.deleteOne();

    return res.status(200).json({
      status: 'success',
      message: 'Coupon deleted successfully',
    });
  } catch (error) {
    return fail(res, 500, error.message || 'Failed to delete coupon');
  }
};
