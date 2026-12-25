import Coupon from '../../models/Coupon.js';
import Restaurant from '../../models/Restaurant.js';
import User from '../../models/User.js';
import mongoose from 'mongoose';
import { resolveCustomers } from '../../services/couponAssignment.js';
import {
  COUPON_AUDIENCES,
  couponCodeTaken,
  couponDate,
  couponSaveError,
  couponTermsProblem,
  mapCouponResponse,
  normaliseCouponType,
} from '../../services/couponRules.js';

const toNumberOrUndefined = (value) => {
  if (value === undefined || value === null || value === '') return undefined;
  const numberValue = Number(value);
  return Number.isNaN(numberValue) ? undefined : numberValue;
};

const getUserId = (req) => req.user?._id || req.user?.id;

const buildCouponPayload = (body, userId, existing = {}) => {
  const discountType =
    body.discountType || body.type
      ? normaliseCouponType(body.discountType || body.type)
      : undefined;
  const minOrderAmount = toNumberOrUndefined(body.minOrderAmount ?? body.minOrderValue);
  const maxDiscountAmount = toNumberOrUndefined(body.maxDiscountAmount ?? body.maxDiscount);
  const usageLimit = toNumberOrUndefined(body.usageLimit);
  const discountValue = toNumberOrUndefined(body.discountValue);
  // The admin console names the window validFrom/validTill; the model calls it
  // startDate/endDate. Both spellings are accepted so neither caller has to
  // translate.
  const expiryDate = body.expiryDate ?? body.endDate ?? body.validTill;
  const startDate = body.startDate ?? body.validFrom;
  const applicableRestaurants = body.applicableRestaurants;

  const payload = {};
  payload.userType = body.userType || existing.userType || 'all';

  if (body.code !== undefined) payload.code = String(body.code).toUpperCase().trim();
  if (
    body.name !== undefined ||
    body.title !== undefined ||
    body.description !== undefined ||
    body.code !== undefined
  ) {
    payload.name =
      body.name || body.title || body.description || body.code || existing.name;
  }
  if (body.description !== undefined) payload.description = body.description || '';
  if (discountType !== undefined) payload.type = discountType;
  if (discountValue !== undefined) payload.discountValue = discountValue;
  if (minOrderAmount !== undefined) payload.minOrderValue = minOrderAmount;
  if (maxDiscountAmount !== undefined) payload.maxDiscount = maxDiscountAmount;
  if (expiryDate !== undefined) payload.endDate = couponDate(expiryDate) ?? existing.endDate;
  if (startDate !== undefined) payload.startDate = couponDate(startDate, 'start') ?? existing.startDate;
  if (usageLimit !== undefined) payload.usageLimit = usageLimit;
  // Sent as null when the admin empties the box: the limit is taken off.
  if (body.minOrderValue === null) payload.minOrderValue = 0;
  if (body.maxDiscount === null) payload.maxDiscount = undefined;
  if (body.usageLimit === null) payload.usageLimit = undefined;
  const perUserLimit = toNumberOrUndefined(body.perUserLimit);
  if (perUserLimit !== undefined) payload.perUserLimit = perUserLimit;
  if (body.perUserLimit === null) payload.perUserLimit = undefined;
  if (Array.isArray(body.activeDays)) {
    const days = [...new Set(body.activeDays.map(Number))].filter((day) => day >= 0 && day <= 6);
    // All seven is the same as no rule.
    payload.activeDays = days.length === 7 ? [] : days;
  }
  if (body.firstOrderOnly !== undefined) payload.firstOrderOnly = Boolean(body.firstOrderOnly);
  if (body.isActive !== undefined) payload.isActive = body.isActive;
  if (applicableRestaurants !== undefined) {
    payload.applicableRestaurants = applicableRestaurants || [];
    payload.isGlobal = !applicableRestaurants || applicableRestaurants.length === 0;
  }
  if (userId && !existing.createdBy) payload.createdBy = userId;
  if (userId && existing.createdBy) payload.updatedBy = userId;

  return payload;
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

/**
 * Who the coupon is for: All, All Vendors, All Users, or Others - the
 * restaurants and customers picked by name. Untouched when no audience was
 * sent, so callers that only change a date do not reset it.
 *
 * With both restaurants and customers picked, those customers can use it at
 * those restaurants. With only one kind picked, the other side is open.
 */
const applyAudience = async (body, payload) => {
  if (body.audience === undefined) return null;
  if (!COUPON_AUDIENCES.includes(body.audience)) return 'Choose who the coupon is for.';

  payload.audience = body.audience;
  if (body.audience !== 'others') {
    payload.applicableRestaurants = [];
    payload.assignedUsers = [];
    payload.isGlobal = true;
    return null;
  }

  const wanted = [...new Set((body.vendorIds ?? []).map(String))];
  if (wanted.some((id) => !mongoose.Types.ObjectId.isValid(id))) return 'One of the vendors is not valid.';
  const restaurants = await Restaurant.find({ _id: { $in: wanted } }).select('_id').lean();
  if (restaurants.length !== wanted.length) return 'One of the selected vendors no longer exists.';

  const { ids, missing } = await resolveCustomers(body.userIds ?? []);
  if (missing.length > 0) return `No customer found for: ${missing.join(', ')}`;
  if (restaurants.length === 0 && ids.length === 0) return 'Select at least one vendor or user.';

  payload.applicableRestaurants = restaurants.map((restaurant) => restaurant._id);
  payload.assignedUsers = ids;
  payload.isGlobal = restaurants.length === 0;
  return null;
};

/** Text a person typed, safe to use inside a regular expression. */
const literal = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * GET /api/admin/coupons/recipients?type=vendor|user&search=
 *
 * Finds vendors or customers for the "Others" picker by ID, name or mobile
 * number. An ID can be whole, or the short form the console prints
 * ("REST1A2B3C4D"), which is the end of the real one.
 */
export const searchCouponRecipients = async (req, res) => {
  try {
    const search = String(req.query.search ?? '').trim().slice(0, 80);
    const type = req.query.type === 'vendor' ? 'vendor' : 'user';
    if (search.length < 2) return res.json({ status: 'success', data: { recipients: [] } });

    const byText = { $regex: literal(search), $options: 'i' };
    const digits = search.replace(/\D/g, '');
    const byPhone =
      digits.length >= 4 && /^[\d\s+()-]+$/.test(search) ? { $regex: digits.slice(-10) } : null;
    const hex = search.replace(/^#?(REST|CUST|USR|USER)?-?/i, '').toLowerCase();
    const byId = /^[a-f0-9]{4,24}$/.test(hex)
      ? { $expr: { $regexMatch: { input: { $toString: '$_id' }, regex: `${hex}$` } } }
      : null;
    const clauses = (extra = []) => [
      { name: byText },
      ...(byPhone ? [{ phone: byPhone }] : []),
      ...(byId ? [byId] : []),
      ...extra,
    ];

    if (type === 'vendor') {
      const owners = await User.find({ role: 'vendor', $or: clauses() }).select('_id').limit(50).lean();
      const restaurants = await Restaurant.find({
        $or: clauses([{ outletId: byText }, { owner: { $in: owners.map((o) => o._id) } }]),
      })
        .select('name phone address outletId owner')
        .populate('owner', 'name phone')
        .limit(20)
        .lean();
      return res.json({
        status: 'success',
        data: {
          recipients: restaurants.map((entry) => ({
            _id: entry._id,
            name: entry.name,
            phone: entry.phone || entry.owner?.phone || '',
            detail: [entry.owner?.name, entry.address?.city].filter(Boolean).join(' · '),
            code: entry.outletId || '',
          })),
        },
      });
    }

    const users = await User.find({ role: 'user', deletedAt: null, $or: clauses([{ email: byText }]) })
      .select('name phone email')
      .limit(20)
      .lean();
    return res.json({
      status: 'success',
      data: {
        recipients: users.map((entry) => ({
          _id: entry._id,
          name: entry.name,
          phone: entry.phone || '',
          detail: entry.email || '',
        })),
      },
    });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: error.message || 'Search failed' });
  }
};

/** Coupons for one audience, reading older ones the way couponAudience does. */
const audienceClause = (audience) => {
  const picked = {
    $or: [
      { 'assignedUsers.0': { $exists: true } },
      { isGlobal: false, 'applicableRestaurants.0': { $exists: true } },
    ],
  };
  if (audience === 'others') return { $or: [{ audience: 'others' }, { audience: null, ...picked }] };
  if (['everyone', 'all'].includes(audience)) {
    return { $or: [{ audience: 'all' }, { audience: null, $nor: [picked] }] };
  }
  return { audience };
};

// GET /api/admin/coupons
export const getCoupons = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      status,
      search,
    } = req.query;

    const and = [];

    if (search) {
      const text = { $regex: literal(String(search)), $options: 'i' };
      and.push({ $or: [{ code: text }, { name: text }] });
    }

    // The same order the console decides in: not started, over, then on or off.
    const now = new Date();
    const running = { startDate: { $not: { $gt: now } }, endDate: { $gte: now } };
    if (status === 'scheduled') and.push({ startDate: { $gt: now } });
    else if (status === 'expired') and.push({ endDate: { $lt: now } });
    else if (status === 'active') and.push({ ...running, isActive: true });
    else if (status === 'inactive') and.push({ ...running, isActive: false });

    if (req.query.discountType) and.push({ type: normaliseCouponType(req.query.discountType) });
    if (req.query.applicableFor) and.push(audienceClause(req.query.applicableFor));

    const query = and.length ? { $and: and } : {};

    const pageNumber = Number(page);
    const limitNumber = Number(limit);
    const total = await Coupon.countDocuments(query);
    const coupons = await Coupon.find(query)
      .select('-redemptionHistory')
      .sort({ createdAt: -1, _id: -1 })
      .skip((pageNumber - 1) * limitNumber)
      .limit(limitNumber)
      .lean();

    return res.status(200).json({
      status: 'success',
      data: { coupons: coupons.map(mapCouponResponse) },
      total,
      page: pageNumber,
      totalPages: Math.ceil(total / limitNumber),
    });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: error.message || 'Failed to fetch coupons',
    });
  }
};

// GET /api/admin/coupons/:id
export const getCouponById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid coupon ID',
      });
    }
    // With names, so the edit form can show who was picked.
    const coupon = await Coupon.findById(id)
      .select('-redemptionHistory')
      .populate('applicableRestaurants', 'name phone')
      .populate('assignedUsers', 'name phone')
      .lean();
    if (!coupon) {
      return res.status(404).json({
        status: 'error',
        message: 'Coupon not found',
      });
    }
    return res.status(200).json({
      status: 'success',
      data: { coupon: mapCouponResponse(coupon) },
    });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: error.message || 'Failed to fetch coupon',
    });
  }
};

// POST /api/admin/coupons
export const createCoupon = async (req, res) => {
  try {
    const {
      code,
      discountType,
      type,
      discountValue,
      expiryDate,
      endDate,
      validTill,
    } = req.body;

    if (
      !code ||
      !(discountType || type) ||
      discountValue === undefined ||
      !(expiryDate || endDate || validTill)
    ) {
      return res.status(400).json({
        status: 'error',
        message: 'Code, discount type, discount value, and expiry date are required',
      });
    }

    if (await couponCodeTaken(code)) {
      return res.status(400).json({
        status: 'error',
        message: 'Coupon code already exists',
      });
    }

    const payload = buildCouponPayload(req.body, getUserId(req));
    const problem = couponTermsProblem(payload);
    if (problem) return res.status(400).json({ status: 'error', message: problem });
    const assignError =
      (await applyAssignment(req.body, payload)) || (await applyAudience(req.body, payload));
    if (assignError) {
      return res.status(400).json({ status: 'error', message: assignError });
    }
    const coupon = await Coupon.create(payload);

    return res.status(201).json({
      status: 'success',
      message: 'Coupon created successfully',
      data: { coupon: mapCouponResponse(coupon) },
    });
  } catch (error) {
    const { status, message } = couponSaveError(error, 'Failed to create coupon');
    return res.status(status).json({ status: 'error', message });
  }
};

// PUT /api/admin/coupons/:id
export const updateCoupon = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid coupon ID',
      });
    }

    const coupon = await Coupon.findById(id);
    if (!coupon) {
      return res.status(404).json({
        status: 'error',
        message: 'Coupon not found',
      });
    }

    const payload = buildCouponPayload(req.body, getUserId(req), coupon);
    const assignError =
      (await applyAssignment(req.body, payload)) || (await applyAudience(req.body, payload));
    if (assignError) {
      return res.status(400).json({ status: 'error', message: assignError });
    }
    if (payload.code && payload.code !== coupon.code && (await couponCodeTaken(payload.code))) {
      return res.status(400).json({ status: 'error', message: 'Coupon code already exists' });
    }
    Object.assign(coupon, payload);
    const problem = couponTermsProblem(coupon);
    if (problem) return res.status(400).json({ status: 'error', message: problem });
    await coupon.save();

    return res.status(200).json({
      status: 'success',
      message: 'Coupon updated successfully',
      data: { coupon: mapCouponResponse(coupon) },
    });
  } catch (error) {
    const { status, message } = couponSaveError(error, 'Failed to update coupon');
    return res.status(status).json({ status: 'error', message });
  }
};

// DELETE /api/admin/coupons/:id
export const deleteCoupon = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid coupon ID',
      });
    }
    const coupon = await Coupon.findByIdAndDelete(id);
    if (!coupon) {
      return res.status(404).json({
        status: 'error',
        message: 'Coupon not found',
      });
    }
    return res.status(200).json({
      status: 'success',
      message: 'Coupon deleted successfully',
    });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: error.message || 'Failed to delete coupon',
    });
  }
};

// PATCH /api/admin/coupons/:id/toggle
export const toggleCoupon = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid coupon ID',
      });
    }
    const coupon = await Coupon.findById(id);
    if (!coupon) {
      return res.status(404).json({
        status: 'error',
        message: 'Coupon not found',
      });
    }
    coupon.isActive = !coupon.isActive;
    coupon.updatedBy = getUserId(req);
    await coupon.save();
    return res.status(200).json({
      status: 'success',
      message: `Coupon ${coupon.isActive ? 'activated' : 'deactivated'}`,
      data: { coupon: mapCouponResponse(coupon) },
    });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: error.message || 'Failed to toggle coupon',
    });
  }
};

// GET /api/admin/coupons/stats
export const getCouponStats = async (req, res) => {
  try {
    const now = new Date();
    const [total, active, expired, inactive] = await Promise.all([
      Coupon.countDocuments({}),
      Coupon.countDocuments({
        isActive: true,
        endDate: { $gte: now },
      }),
      Coupon.countDocuments({
        endDate: { $lt: now },
      }),
      Coupon.countDocuments({ isActive: false }),
    ]);

    return res.status(200).json({
      status: 'success',
      data: { total, active, expired, inactive },
    });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: error.message || 'Failed to fetch coupon stats',
    });
  }
};