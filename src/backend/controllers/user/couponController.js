import Coupon from '../../models/Coupon.js';
import { couponIsForUser, visibleToClause } from '../../services/couponAssignment.js';
import { couponIsSpent, couponTimingProblem } from '../../services/couponRules.js';

export const validateCoupon = async (req, res) => {
  try {
    const { code, orderTotal, orderSubtotal, restaurantId } = req.body;
    const userId = req.user?._id || req.user?.id;
    const billTotal = Number(orderTotal || 0);
    const discountBase = Number.isFinite(Number(orderSubtotal))
      ? Number(orderSubtotal)
      : billTotal;

    if (!code) {
      return res.status(400).json({
        success: false,
        message: 'Coupon code is required',
      });
    }

    if (!Number.isFinite(discountBase) || discountBase <= 0) {
      return res.status(400).json({
        success: false,
        message: 'Invalid order amount',
      });
    }

    const coupon = await Coupon.findOne({
      code: code.toUpperCase().trim(),
      isActive: true,
      ...visibleToClause(userId),
    });

    if (!coupon || !couponIsForUser(coupon, userId)) {
      return res.status(404).json({
        success: false,
        message: 'Invalid or expired coupon code',
      });
    }

    const now = new Date();
    if (coupon.startDate && now < coupon.startDate) {
      return res.status(400).json({
        success: false,
        message: 'Coupon is not active yet',
      });
    }
    if (coupon.endDate && now > coupon.endDate) {
      return res.status(400).json({
        success: false,
        message: 'Coupon has expired',
      });
    }

    if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) {
      return res.status(400).json({
        success: false,
        message: 'Coupon usage limit reached',
      });
    }

    if (coupon.perUserLimit) {
      const userUsageCount = coupon.redemptionHistory.filter(
        r => r.userId?.toString() === userId?.toString()
      ).length;
      if (userUsageCount >= coupon.perUserLimit) {
        return res.status(400).json({
          success: false,
          message: 'You have already used this coupon',
        });
      }
    }

    const timing = await couponTimingProblem(coupon, userId, now);
    if (timing) return res.status(400).json({ success: false, message: timing });

    if (coupon.minOrderValue && discountBase < coupon.minOrderValue) {
      return res.status(400).json({
        success: false,
        message: `Minimum order value is ₹${coupon.minOrderValue}`,
      });
    }

    if (!coupon.isGlobal && coupon.applicableRestaurants?.length > 0) {
      const isApplicable = coupon.applicableRestaurants.some(
        r => r.toString() === restaurantId?.toString()
      );
      if (!isApplicable) {
        return res.status(400).json({
          success: false,
          message: 'Coupon is not valid for this restaurant',
        });
      }
    }

    let discountAmount = 0;
    if (coupon.type === 'flat') {
      discountAmount = coupon.discountValue;
    } else if (coupon.type === 'percentage') {
      discountAmount = (discountBase * coupon.discountValue) / 100;
      if (coupon.maxDiscount) {
        discountAmount = Math.min(discountAmount, coupon.maxDiscount);
      }
    } else if (coupon.type === 'bogo') {
      discountAmount = coupon.discountValue;
    }

    discountAmount = Math.min(discountAmount, discountBase);
    discountAmount = Math.round(discountAmount);

    return res.json({
      success: true,
      message: 'Coupon applied successfully',
      data: {
        code: coupon.code,
        name: coupon.name,
        description: coupon.description,
        type: coupon.type,
        discountValue: coupon.discountValue,
        discountAmount,
        finalTotal: Math.max(0, billTotal - discountAmount),
      },
    });
  } catch (err) {
    console.error('Coupon validate error:', err);
    res.status(500).json({
      success: false,
      message: 'Server error',
    });
  }
};

export const getAvailableCoupons = async (req, res) => {
  try {
    const { restaurantId } = req.query;
    const userId = req.user?._id || req.user?.id || null;
    const now = new Date();

    /*
     * Active, in date, and either meant for everyone or issued to the
     * customer asking. A coupon issued to one customer is never listed for
     * anybody else, and is not listed at all when nobody is signed in.
     */
    const query = {
      isActive: true,
      startDate: { $lte: now },
      endDate: { $gte: now },
      $and: [visibleToClause(userId)],
    };

    // If restaurant is provided, we can filter globally applicable OR restaurant-specific coupons
    if (restaurantId) {
      query.$and.push({
        $or: [
          { isGlobal: true },
          { applicableRestaurants: restaurantId },
          { applicableRestaurants: { $size: 0 } },
        ],
      });
    }

    const found = await Coupon.find(query).sort({ createdAt: -1 }).lean();
    // One whose uses have run out, or that is not for today or this customer,
    // would only be refused at checkout. Whose
    // coupon it is, and who has used it, stays on the server: the app is told
    // "issued to you" without seeing anyone's id.
    const usable = await Promise.all(
      found.map(
        async (coupon) =>
          !couponIsSpent(coupon, userId) && !(await couponTimingProblem(coupon, userId, now))
      )
    );
    const coupons = found
      .filter((_coupon, index) => usable[index])
      .map(({ redemptionHistory: _history, assignedUsers = [], createdBy: _by, ...coupon }) => ({
        ...coupon,
        issuedToYou: Boolean(userId) && assignedUsers.some((id) => String(id) === String(userId)),
      }));

    return res.json({
      success: true,
      data: { coupons },
    });
  } catch (err) {
    console.error('Fetch coupons error:', err);
    res.status(500).json({
      success: false,
      message: 'Failed to fetch coupons',
    });
  }
};
