import Order from '../../models/Order.js';
import { checkFully } from '../../services/serviceabilityService.js';
import User from '../../models/User.js';
import Restaurant from '../../models/Restaurant.js';
import FoodItem from '../../models/FoodItem.js';
import Combo from '../../models/Combo.js';
import Coupon from '../../models/Coupon.js';
import Refund from '../../models/Refund.js';
import PaymentLog from '../../models/PaymentLog.js';
import RefundLog from '../../models/RefundLog.js';
import Settings from '../../models/Settings.js';
import Wallet from '../../models/Wallet.js';
import WalletTransaction from '../../models/WalletTransaction.js';
import { deriveOrderNumberFromId } from '../../models/Order.js';
import mongoose from 'mongoose';
import crypto from 'crypto';
import axios from 'axios';
import { computeDynamicEta } from '../../services/etaService.js';
import { startRadiusDispatch } from '../../services/radiusDispatchService.js';
import { announceCancelled } from '../../services/riderPushService.js';
import notificationService from '../../services/notificationService.js';
import websocketService from '../../services/websocketService.js';
import { couponIsForUser } from '../../services/couponAssignment.js';
import { applyWalletUse, planWalletUse, returnWalletUse } from '../../services/walletBuckets.js';
import { capturedPaymentFor } from './razorpayController.js';
import { settleOrderPayment } from '../../utils/razorpaySettlement.js';

const toRad = (deg) => (deg * Math.PI) / 180;
const haversineKm = (a, b) => {
  const R = 6371;
  const dLat = toRad((b.latitude || 0) - (a.latitude || 0));
  const dLng = toRad((b.longitude || 0) - (a.longitude || 0));
  const s1 = Math.sin(dLat / 2) ** 2;
  const s2 = Math.cos(toRad(a.latitude || 0)) * Math.cos(toRad(b.latitude || 0)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.atan2(Math.sqrt(s1 + s2), Math.sqrt(1 - (s1 + s2)));
};

const computeDistancePricing = async ({ restaurant, deliveryAddress }) => {
  const settings = await Settings.getSettings();
  const cfg = settings?.distancePricing || {
    distanceEnabled: true, thresholdKm: 3, baseFee: 30, perKmExtra: 10, maxDeliveryKm: null, maxDeliveryFee: null,
  };
  const thresholdKm = Number(cfg.thresholdKm ?? 3);
  const baseFee = Number(cfg.baseFee ?? 30);
  const perKmExtra = Number(cfg.perKmExtra ?? 10);
  const maxDeliveryKm = cfg.maxDeliveryKm == null ? null : Number(cfg.maxDeliveryKm);
  const maxDeliveryFee = cfg.maxDeliveryFee == null ? null : Number(cfg.maxDeliveryFee);

  const restCoords = restaurant?.address?.coordinates || {};
  const userCoords = deliveryAddress?.coordinates || {};
  const cacheKey = [
    Number(restCoords.latitude || 0).toFixed(4),
    Number(restCoords.longitude || 0).toFixed(4),
    Number(userCoords.latitude || 0).toFixed(4),
    Number(userCoords.longitude || 0).toFixed(4),
  ].join(':');
  if (!global.__distanceCache) global.__distanceCache = new Map();
  let distanceKmUsed = 0;
  let distanceSource = 'haversine_fallback';

  const cached = global.__distanceCache.get(cacheKey);
  if (cached && (Date.now() - cached.ts < 15 * 60 * 1000)) {
    distanceKmUsed = cached.km;
    distanceSource = 'cache';
  } else if (restCoords.latitude && restCoords.longitude && userCoords.latitude && userCoords.longitude) {
    const key = process.env.GOOGLE_MAPS_API_KEY;
    if (key) {
      try {
        const origins = `${restCoords.latitude},${restCoords.longitude}`;
        const destinations = `${userCoords.latitude},${userCoords.longitude}`;
        const dm = await axios.get('https://maps.googleapis.com/maps/api/distancematrix/json', {
          params: {
            origins,
            destinations,
            mode: 'driving',
            units: 'metric',
            key,
          },
          timeout: 8000,
        });
        const meters = dm?.data?.rows?.[0]?.elements?.[0]?.distance?.value;
        if (Number.isFinite(meters) && meters > 0) {
          distanceKmUsed = meters / 1000;
          distanceSource = 'route_api';
        }
      } catch (err) {
        console.warn('[DistancePricing] Distance Matrix failed, fallback to haversine');
      }
    }
    if (!distanceKmUsed) {
      distanceKmUsed = haversineKm(restCoords, userCoords);
      distanceSource = 'haversine_fallback';
    }
    if (distanceKmUsed > 0) {
      global.__distanceCache.set(cacheKey, { km: distanceKmUsed, ts: Date.now() });
    }
  }
  if (!Number.isFinite(distanceKmUsed) || distanceKmUsed < 0) distanceKmUsed = 0;

  if (maxDeliveryKm != null && distanceKmUsed > maxDeliveryKm) {
    const err = new Error(`Delivery unavailable beyond ${maxDeliveryKm} km`);
    err.code = 'DELIVERY_OUT_OF_RANGE';
    throw err;
  }

  // Distance/radius pricing is the source of truth for customer quotes and
  // order creation. The fee is calculated from the driving route distance
  // when Google Maps is configured, with Haversine as a safe fallback.
  let deliveryFee = Number(restaurant?.deliveryFee || 0);
  let extraKm = 0;
  let extraFee = 0;
  if (cfg.distanceEnabled !== false) {
    // The first threshold is covered by the base fee. Every started kilometre
    // beyond it adds the configured per-km amount, matching food-delivery
    // radius pricing while keeping all values configurable from Admin.
    extraKm = Math.max(0, Math.ceil(Math.max(0, distanceKmUsed - thresholdKm)));
    extraFee = extraKm * perKmExtra;
    deliveryFee = baseFee + extraFee;
    if (maxDeliveryFee != null) deliveryFee = Math.min(deliveryFee, maxDeliveryFee);
  }
  return {
    distanceKmUsed: Number(distanceKmUsed.toFixed(2)),
    distanceSource,
    deliveryFee: Number(deliveryFee.toFixed(2)),
    deliveryFeeBreakdown: {
      baseFee,
      extraKm,
      extraFee: Number(extraFee.toFixed(2)),
      totalDeliveryFee: Number(deliveryFee.toFixed(2)),
    },
  };
};

const buildPricedOrderItems = async ({ restaurant, items = [] }) => {
  const orderItems = [];
  let subtotal = 0;

  for (const item of items) {
    if (!item.foodItemId) {
      const err = new Error('Food item ID is required for all items');
      err.statusCode = 400;
      throw err;
    }

    if (!mongoose.Types.ObjectId.isValid(item.foodItemId)) {
      const err = new Error('Invalid ObjectId provided for foodItemId');
      err.statusCode = 400;
      throw err;
    }

    // Check FoodItem first, then Combo
    let foodItem = await FoodItem.findById(item.foodItemId);
    let isCombo = false;

    if (!foodItem) {
      // Try Combo collection
      const combo = await Combo.findById(item.foodItemId);
      if (combo) {
        isCombo = true;
        // Treat combo as a food item for pricing
        foodItem = {
          _id: combo._id,
          name: combo.name,
          price: combo.comboPrice,
          isAvailable: combo.isAvailable,
          restaurantId: combo.restaurantId,
          image: combo.image || '',
          addons: (combo.addons || []).map((addon) => ({
            name: addon.name,
            price: addon.price,
            isAvailable: addon.available,
          })),
        };
      }
    }

    if (!foodItem) {
      const err = new Error(`Food item not found with ID: ${item.foodItemId}. Please add items to cart again from the restaurant menu.`);
      err.statusCode = 400;
      err.code = 'FOOD_ITEM_NOT_FOUND';
      throw err;
    }

    /*
     * The switch and the schedule, together.
     *
     * `isAvailable` alone was the whole test, so a dish limited to specific
     * hours or specific days could be ordered at any hour of any day — the
     * schedule the vendor set was stored and never consulted anywhere.
     */
    if (typeof foodItem.isOrderableAt === 'function'
      ? !foodItem.isOrderableAt()
      : !foodItem.isAvailable) {
      const err = new Error(`${foodItem.name} is currently unavailable`);
      err.statusCode = 400;
      throw err;
    }

    const itemRestaurantId = foodItem.restaurantId?.toString?.() || foodItem.restaurantId;
    const requestedRestaurantId = restaurant._id?.toString?.() || restaurant.id;
    if (itemRestaurantId !== requestedRestaurantId) {
      const err = new Error('You can only order from one restaurant at a time. Please clear your cart and add items from a single restaurant.');
      err.statusCode = 400;
      err.code = 'MULTIPLE_RESTAURANTS';
      throw err;
    }

    const qty = Number(item.quantity || 0);
    if (!Number.isFinite(qty) || qty <= 0) {
      const err = new Error('Invalid item quantity');
      err.statusCode = 400;
      throw err;
    }

    const modifierGroups = Array.isArray(foodItem.modifierGroups) ? foodItem.modifierGroups : [];
    const legacyGroups = modifierGroups.length > 0 ? modifierGroups : ((item.selectedAddons || []).length > 0 ? [{
      _id: 'legacy-addons',
      name: 'Add-ons',
      required: false,
      minSelect: 0,
      maxSelect: null,
      options: (foodItem.addons || []).map((addon, idx) => ({
        _id: addon._id || `legacy-${idx}`,
        name: addon.name,
        price: addon.price || 0,
        isAvailable: true,
      })),
    }] : []);

    const selectedModifiersInput = Array.isArray(item.selectedModifiers) ? item.selectedModifiers : [];
    const selectedModifiers = [];
    let modifiersTotal = 0;
    /*
     * A size group prices the dish rather than adding to it, so the chosen
     * option's price replaces the base price. Null until such a group is
     * resolved; the dish's own price stands otherwise.
     */
    let absoluteBase = null;

    for (const group of legacyGroups) {
      const groupId = String(group._id);
      const selectedGroup = selectedModifiersInput.find((g) => String(g.groupId) === groupId);
      const selectedOptionIds = Array.isArray(selectedGroup?.optionIds) ? selectedGroup.optionIds.map((id) => String(id)) : [];
      const availableOptions = Array.isArray(group.options) ? group.options.filter((o) => o.isAvailable !== false) : [];
      let pickedOptions = availableOptions.filter((opt) => selectedOptionIds.includes(String(opt._id)));

      /*
       * Nothing chosen in a required group means the default, not a refusal.
       *
       * The vendor marks one option as the default and the menu quotes its
       * price, so an order that names no option is an order for that one. It
       * used to be rejected outright, which made every dish a vendor gave
       * variants to impossible to order.
       */
      if (!pickedOptions.length && availableOptions.length && group.required) {
        const fallback = availableOptions.find((o) => o.isDefault) || availableOptions[0];
        pickedOptions = [fallback];
      }

      const minSelect = Number(group.minSelect ?? (group.required ? 1 : 0));
      const maxSelect = group.maxSelect == null ? null : Number(group.maxSelect);

      if (group.required && pickedOptions.length < Math.max(1, minSelect)) {
        const err = new Error(`Please select required options for "${group.name}"`);
        err.statusCode = 400;
        err.code = 'REQUIRED_MODIFIER_MISSING';
        throw err;
      }
      if (pickedOptions.length < minSelect) {
        const err = new Error(`Please select at least ${minSelect} option(s) for "${group.name}"`);
        err.statusCode = 400;
        err.code = 'MIN_MODIFIER_NOT_MET';
        throw err;
      }
      if (maxSelect != null && pickedOptions.length > maxSelect) {
        const err = new Error(`Please select at most ${maxSelect} option(s) for "${group.name}"`);
        err.statusCode = 400;
        err.code = 'MAX_MODIFIER_EXCEEDED';
        throw err;
      }

      const groupTotal = pickedOptions.reduce((sum, option) => sum + Number(option.price || 0), 0);
      // An absolute group sets the price; it does not add to it. Adding it
      // charged the dish twice — "Full ₹220" on a ₹220 dish billed ₹440.
      if (group.priceMode === 'absolute' && pickedOptions.length) {
        absoluteBase = groupTotal;
      } else {
        modifiersTotal += groupTotal;
      }
      selectedModifiers.push({
        groupId,
        groupName: group.name,
        optionIds: pickedOptions.map((o) => String(o._id)),
        options: pickedOptions.map((o) => ({
          id: String(o._id),
          name: o.name,
          price: Number(o.price || 0),
        })),
        totalPrice: groupTotal,
      });
    }

    /*
     * Extras are priced from the menu, never from the request. The price the
     * app sent used to be added as it came, so an edited request could name
     * its own price for an extra - a negative one included - and take money
     * off the bill with it.
     */
    const selectedAddons = (Array.isArray(item.selectedAddons) ? item.selectedAddons : []).map(
      (chosen) => {
        const name = String(chosen?.name ?? '').trim();
        const onMenu = (foodItem.addons || []).find(
          (addon) => String(addon.name).trim() === name && addon.isAvailable !== false
        );
        if (!onMenu) {
          const err = new Error(
            `"${name || 'An extra'}" is no longer available with ${foodItem.name}. Please remove the dish and add it again.`
          );
          err.statusCode = 400;
          err.code = 'ADDON_UNAVAILABLE';
          throw err;
        }
        return { name: onMenu.name, price: Number(onMenu.price || 0) };
      }
    );
    const addonsTotal = selectedAddons.reduce((sum, addon) => sum + addon.price, 0);
    const itemPrice = (absoluteBase ?? Number(foodItem.price || 0)) + modifiersTotal + addonsTotal;
    const itemTotal = itemPrice * qty;
    subtotal += itemTotal;

    orderItems.push({
      foodItemId: foodItem._id,
      quantity: qty,
      selectedAddons,
      selectedModifiers: isCombo ? [] : selectedModifiers,
      modifiersTotal: isCombo ? 0 : modifiersTotal,
      price: itemPrice,
      name: foodItem.name,
      isCombo: isCombo,
    });
  }

  return {
    orderItems,
    subtotal: Number(subtotal.toFixed(2)),
  };
};

/**
 * `orderTotal` here is the item total (subtotal) - the figure the coupon's
 * minimum order value and its percentage are measured against. It used to be
 * the whole bill with taxes and fees, so a 10% coupon took 10% off the GST and
 * the delivery fee too, and a minimum order of 200 was met by a 150 basket that
 * carried 60 of charges. The coupon list, `/coupons/validate` and the app all
 * talk about the item total; this now agrees with them.
 */
const calculateCouponDiscount = async ({ couponCode, orderTotal, restaurantId, userId }) => {
  const code = String(couponCode || '').trim().toUpperCase();
  if (!code) return { couponCode: '', discount: 0, coupon: null };

  const now = new Date();
  const coupon = await Coupon.findOne({ code, isActive: true });
  if (!coupon) {
    const err = new Error('Invalid or expired coupon code');
    err.statusCode = 400;
    err.code = 'INVALID_COUPON';
    throw err;
  }

  if ((coupon.startDate && now < coupon.startDate) || (coupon.endDate && now > coupon.endDate)) {
    const err = new Error('Invalid or expired coupon code');
    err.statusCode = 400;
    err.code = 'INVALID_COUPON';
    throw err;
  }

  // A coupon issued to particular customers is theirs alone.
  if (!couponIsForUser(coupon, userId)) {
    const err = new Error('Invalid or expired coupon code');
    err.statusCode = 400;
    err.code = 'INVALID_COUPON';
    throw err;
  }

  if (coupon.usageLimit && coupon.usedCount >= coupon.usageLimit) {
    const err = new Error('Coupon usage limit reached');
    err.statusCode = 400;
    err.code = 'COUPON_LIMIT_REACHED';
    throw err;
  }

  if (coupon.perUserLimit) {
    const userUsageCount = coupon.redemptionHistory.filter(
      (entry) => entry.userId && String(entry.userId) === String(userId)
    ).length;
    if (userUsageCount >= coupon.perUserLimit) {
      const err = new Error('You have already used this coupon');
      err.statusCode = 400;
      err.code = 'COUPON_USER_LIMIT_REACHED';
      throw err;
    }
  }

  if (coupon.minOrderValue && orderTotal < coupon.minOrderValue) {
    const err = new Error(`Minimum order value is ₹${coupon.minOrderValue}`);
    err.statusCode = 400;
    err.code = 'COUPON_MIN_ORDER_NOT_MET';
    throw err;
  }

  if (!coupon.isGlobal && coupon.applicableRestaurants?.length > 0) {
    const applies = coupon.applicableRestaurants.some((id) => String(id) === String(restaurantId));
    if (!applies) {
      const err = new Error('Coupon not applicable for this restaurant');
      err.statusCode = 400;
      err.code = 'COUPON_NOT_APPLICABLE';
      throw err;
    }
  }

  let discount = 0;
  if (coupon.type === 'flat') {
    discount = Number(coupon.discountValue || 0);
  } else if (coupon.type === 'percentage') {
    discount = (orderTotal * Number(coupon.discountValue || 0)) / 100;
    if (coupon.maxDiscount) discount = Math.min(discount, Number(coupon.maxDiscount));
  } else if (coupon.type === 'bogo') {
    discount = Number(coupon.discountValue || 0);
  }

  return {
    couponCode: code,
    discount: Math.min(Math.round(discount), Math.round(orderTotal)),
    coupon,
    // Carried onto the order so the payout knows whose money this was.
    fundedBy: coupon.fundedBy === 'vendor' ? 'vendor' : 'platform',
  };
};

/*
 * Money is worked out in paise so that a bill's lines always add up to its
 * total. Each line is rounded to the paisa once, and the total is the sum of
 * those rounded lines - never a separately rounded sum of unrounded ones, which
 * is how a bill could show 30.00 + 8.00 + 112.40 against a total of 150.41.
 */
const toPaise = (rupees) => Math.round((Number(rupees) || 0) * 100);
const fromPaise = (paise) => paise / 100;
const round2 = (rupees) => fromPaise(toPaise(rupees));

/** The platform fee on every order, in rupees. GST at 18% is charged on it. */
export const PLATFORM_FEE = 10;

/**
 * How much of the customer's Reditoe Money may go towards this order.
 *
 * Two balances (client request, 17 Dec 2026): money the customer added pays
 * up to 100% of the order; each admin credit pays up to the percentage set
 * when it was added. Admin credit is used first. See services/walletBuckets.js.
 * A customer whose balance predates the wallet document is read from the user
 * record, as their own money.
 */
const computeWalletUsage = async ({ user, payableBeforeWallet }) => {
  try {
    const userWallet =
      (await Wallet.findOne({ userId: user._id })) ||
      { balance: Number(user.walletBalance ?? 0), heldAmount: 0, adminCredits: [] };
    const plan = planWalletUse(userWallet, payableBeforeWallet);
    return {
      walletUsed: plan.total,
      spendable: round2(plan.userBalance + plan.adminBalance - Number(userWallet.heldAmount || 0)),
      fromUser: plan.fromUser,
      fromAdmin: plan.fromAdmin,
    };
  } catch (walletCheckErr) {
    console.log('Wallet check error:', walletCheckErr.message);
    return { walletUsed: 0, spendable: 0, fromUser: 0, fromAdmin: 0 };
  }
};

/**
 * The one place an order's bill is worked out.
 *
 * The price preview and order creation each carried their own copy of this
 * arithmetic, and the preview's copy knew nothing of coupons or Reditoe Money.
 * So the checkout screen quoted one figure, the app patched its own coupon
 * discount onto it, and the order that was created charged a third - with the
 * admin console then showing a breakdown that left the discount out. Both
 * callers now ask this, and what it returns is what is stored, charged and
 * shown:
 *
 *   total = subtotal + packagingFee + deliveryFee + platformFee
 *           + gstAndPackaging + tip - discount - walletUsed
 *
 * The order of the deductions matters: the coupon comes off the item total
 * first, and the wallet is then capped against what is still owed.
 *
 * `strictCoupon` decides what a coupon that does not apply means. Creating an
 * order refuses it; a preview carries on without the discount and says why in
 * `couponError`, so the basket can still be priced while the customer is told.
 */
const priceOrder = async ({
  restaurant,
  items,
  deliveryAddress,
  tip = 0,
  packagingFee = 0,
  couponCode = '',
  useWallet = false,
  user,
  userId,
  strictCoupon = true,
  quoteWalletCap = false,
}) => {
  const { orderItems, subtotal: rawSubtotal } = await buildPricedOrderItems({ restaurant, items });
  const subtotal = round2(rawSubtotal);

  // Platform fee: a fixed 10 on every order (client decision, 17 Dec 2026).
  const platformFee = PLATFORM_FEE;

  const distancePricing = await computeDistancePricing({ restaurant, deliveryAddress });
  const deliveryFee = round2(distancePricing.deliveryFee);

  // GST: 5% on the items, 18% on the delivery fee and on the platform fee.
  const tax = round2(subtotal * 0.05);
  const deliveryGST = round2(deliveryFee * 0.18);
  const platformGST = round2(platformFee * 0.18);
  const gstAndPackaging = round2(tax + deliveryGST + platformGST);

  // Neither may be negative: a negative tip or packaging fee sent by a client
  // would otherwise come off the total as a discount.
  const finalTip = round2(Math.max(0, Number(tip) || 0));
  const finalPackagingFee = round2(
    Math.max(0, Number(restaurant.dailyPackagingFee || packagingFee || 0))
  );

  const grossTotal = fromPaise(
    toPaise(subtotal) +
      toPaise(gstAndPackaging) +
      toPaise(platformFee) +
      toPaise(deliveryFee) +
      toPaise(finalTip) +
      toPaise(finalPackagingFee)
  );

  let couponResult = { couponCode: '', discount: 0, coupon: null };
  let couponError = null;
  try {
    couponResult = await calculateCouponDiscount({
      couponCode,
      orderTotal: subtotal,
      restaurantId: restaurant._id,
      userId,
    });
  } catch (err) {
    if (strictCoupon || !err.code?.includes?.('COUPON')) throw err;
    couponError = { code: err.code, message: err.message };
    couponResult = { couponCode: '', discount: 0, coupon: null };
  }
  const discount = round2(couponResult.discount);

  const payableBeforeWallet = fromPaise(toPaise(grossTotal) - toPaise(discount));

  // A preview also says what the wallet could cover, so the checkout screen
  // can offer it without carrying its own copy of the cap.
  const wallet = user && (useWallet || quoteWalletCap)
    ? await computeWalletUsage({ user, payableBeforeWallet })
    : { walletUsed: 0, spendable: 0, fromUser: 0, fromAdmin: 0 };
  const walletCap = round2(wallet.walletUsed);
  const walletUsed = useWallet ? walletCap : 0;

  const total = fromPaise(toPaise(payableBeforeWallet) - toPaise(walletUsed));

  return {
    orderItems,
    subtotal,
    tax,
    deliveryGST,
    platformGST,
    gstAndPackaging,
    platformFee,
    deliveryFee,
    packagingFee: finalPackagingFee,
    tip: finalTip,
    grossTotal,
    couponResult,
    couponError,
    discount,
    payableBeforeWallet,
    walletCap,
    walletUsed,
    total,
    distancePricing,
  };
};

export const previewOrderPricing = async (req, res) => {
  try {
    const {
      restaurantId,
      items = [],
      deliveryAddress,
      tip = 0,
      couponCode = '',
      useWallet = false,
    } = req.body;
    if (!restaurantId || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ status: 'error', message: 'restaurantId and items are required' });
    }
    const restaurant = await Restaurant.findById(restaurantId);
    if (!restaurant) return res.status(404).json({ status: 'error', message: 'Restaurant not found' });

    const userId = req.user?._id || req.user?.id;
    const user = userId ? await User.findById(userId) : null;

    const bill = await priceOrder({
      restaurant,
      items,
      deliveryAddress,
      tip,
      couponCode,
      useWallet: Boolean(useWallet),
      user,
      userId,
      strictCoupon: false,
      quoteWalletCap: true,
    });
    const eta = await computeDynamicEta({
      restaurant,
      userCoordinates: deliveryAddress?.coordinates,
    });

    return res.status(200).json({
      status: 'success',
      data: {
        subtotal: bill.subtotal,
        gst: bill.tax,
        deliveryGST: bill.deliveryGST,
        platformGST: bill.platformGST,
        totalGST: bill.gstAndPackaging,
        platformFee: bill.platformFee,
        packagingFee: bill.packagingFee,
        tip: bill.tip,
        distanceKmUsed: bill.distancePricing.distanceKmUsed,
        distanceSource: bill.distancePricing.distanceSource,
        deliveryFee: bill.deliveryFee,
        deliveryFeeBreakdown: bill.distancePricing.deliveryFeeBreakdown,
        estimatedDeliveryMinutes: eta.estimatedDeliveryMinutes,
        etaSource: eta.etaSource,
        etaBreakdown: eta.etaBreakdown,
        // The bill before any coupon or wallet money comes off it.
        grossTotal: bill.grossTotal,
        couponCode: bill.couponResult.couponCode,
        discount: bill.discount,
        couponError: bill.couponError,
        walletUsed: bill.walletUsed,
        // The most Reditoe Money this bill could take, whether or not it is switched on.
        walletCap: bill.walletCap,
        // What the customer pays: the same figure the order will be created at.
        finalTotal: bill.total,
      },
    });
  } catch (error) {
    if (error?.code === 'DELIVERY_OUT_OF_RANGE') {
      return res.status(409).json({ status: 'error', message: error.message, code: error.code });
    }
    return res.status(error.statusCode || 500).json({ status: 'error', code: error.code, message: error.message || 'Failed to preview pricing' });
  }
};

/**
 * The delivery address with its pin marked approximate when it is one.
 *
 * The app sends back only latitude and longitude, so whether the point was
 * taken at the door or looked up from the text is read from the saved address
 * it came from.
 */
const withPinQuality = (deliveryAddress, savedAddresses) => {
  const pin = deliveryAddress?.coordinates;
  if (pin?.latitude == null) return deliveryAddress;
  const approximate = (savedAddresses || []).some(
    ({ coordinates: saved }) =>
      saved?.approximate &&
      Number(saved.latitude) === Number(pin.latitude) &&
      Number(saved.longitude) === Number(pin.longitude)
  );
  return approximate
    ? { ...deliveryAddress, coordinates: { ...pin, approximate: true } }
    : deliveryAddress;
};

// Create order - POST /api/orders/create
export const createOrder = async (req, res) => {
  try {
    const {
      restaurantId,
      items,
      useWallet = false,
      deliveryAddress,
      paymentMethod = 'cod',
      notes,
      tip = 0,
      packagingFee = 0,
      couponCode = '',
    } = req.body;

    // DEBUG LOGGING
    console.log("PAYMENT METHOD:", paymentMethod);
    console.log("RESTAURANT ID:", restaurantId);
    console.log("ADDRESS ID:", deliveryAddress?.id || 'N/A');

    // Get user from auth middleware
    const userId = req.user?._id || req.user?.id;
    if (!userId) {
      return res.status(401).json({
        status: 'error',
        message: 'User authentication required',
      });
    }

    // OBJECTID VALIDATION
    if (!mongoose.Types.ObjectId.isValid(userId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid ObjectId provided for userId'
      });
    }

    if (!mongoose.Types.ObjectId.isValid(restaurantId)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid ObjectId provided for restaurantId'
      });
    }

    // Validate addressId if provided
    if (deliveryAddress?.id && !mongoose.Types.ObjectId.isValid(deliveryAddress.id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid ObjectId provided for addressId'
      });
    }

    // Validate required fields
    if (!restaurantId) {
      return res.status(400).json({
        status: 'error',
        message: 'Restaurant ID is required',
      });
    }

    // Validate restaurantId is a valid MongoDB ObjectId - with enhanced fallback
    let restaurant = null;
    
    // Strategy 1: Try ObjectId validation and lookup
    if (mongoose.Types.ObjectId.isValid(restaurantId)) {
      restaurant = await Restaurant.findById(restaurantId);
    }
    
    // Strategy 2: If ObjectId fails, try string-based lookup
    if (!restaurant) {
      restaurant = await Restaurant.findOne({
        $or: [
          { _id: restaurantId },
          { customId: restaurantId },
          { name: { $regex: new RegExp(`^${restaurantId}$`, 'i') } }
        ]
      });
    }
    
    // Strategy 3: Final attempt with direct string match
    if (!restaurant && typeof restaurantId === 'string') {
      restaurant = await Restaurant.findOne({ 
        name: restaurantId 
      });
    }
    
    if (!restaurant) {
      return res.status(400).json({
        status: 'error',
        message: `Restaurant not found with ID: ${restaurantId}. Please add items to cart again from the restaurant menu.`,
        code: 'RESTAURANT_NOT_FOUND',
        suggestion: 'Try browsing restaurants and adding items fresh from the menu.'
      });
    }

    const isApprovedForOrdering =
      restaurant.status === 'approved' &&
      restaurant.isEnabled === true &&
      restaurant.isApproved !== false &&
      restaurant.isActive !== false;

    if (!isApprovedForOrdering) {
      return res.status(409).json({
        status: 'error',
        message: 'Restaurant is currently unavailable',
        code: 'RESTAURANT_UNAVAILABLE',
      });
    }

    // Authoritative availability guard: block new orders when restaurant is offline
    if (restaurant.isOpen !== true) {
      return res.status(409).json({
        status: 'error',
        message: 'Restaurant is currently offline',
        code: 'RESTAURANT_OFFLINE',
      });
    }

    /**
     * The last word on whether this delivery may be offered at all.
     *
     * The listing already said yes or no, and the app acted on it - but a
     * customer can change their address between the menu and the payment
     * screen, a vendor can shrink their radius while a basket sits open, and
     * an app can be persuaded to send whatever it likes. So the question is
     * asked again here, against the address the order is actually for, and
     * this answer is the one that counts.
     */
    const reach = await checkFully({
      restaurant,
      customer: deliveryAddress?.coordinates,
    });

    if (!reach.serviceable && reach.reason !== 'customer_location_unknown') {
      return res.status(409).json({
        status: 'error',
        code: 'NOT_SERVICEABLE',
        message: reach.message,
        data: {
          deliveryRadiusKm: reach.radiusKm,
          distanceKm: reach.distanceKm,
          reason: reach.reason,
        },
      });
    }

    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({
        status: 'error',
        message: 'Order must contain at least one item',
      });
    }

    // Validate restaurant exists - moved up since we already fetched it
    // The restaurant validation is now done above with the ObjectId check

    // Validate user exists and get wallet balance
    const user = await User.findById(userId);
    if (!user) {
      return res.status(404).json({
        status: 'error',
        message: 'User not found',
      });
    }

    /*
     * The bill comes from the same calculation the checkout screen was quoted
     * from (see `priceOrder`), so the amount charged, the amount stored and
     * the amount the admin console prints cannot differ from what was shown.
     * A coupon that does not apply refuses the order here rather than quietly
     * dropping the discount the customer was promised.
     */
    const bill = await priceOrder({
      restaurant,
      items,
      deliveryAddress,
      tip,
      packagingFee,
      couponCode,
      useWallet,
      user,
      userId,
      strictCoupon: true,
    });
    const {
      orderItems,
      subtotal,
      tax,
      gstAndPackaging,
      platformFee,
      deliveryFee,
      distancePricing,
      couponResult,
      walletUsed,
    } = bill;
    const finalTip = bill.tip;
    const finalPackagingFee = bill.packagingFee;
    const total = bill.total;

    // Validate that total is not negative
    if (total < 0) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid order total calculation',
      });
    }

    const roundedTotal = Number(total.toFixed(2));

    /*
     * The method has to be one the server knows, and cash has to be allowed.
     *
     * Anything unrecognised used to fall through to 'cod'. The app sends the
     * label the customer picked - "UPI", "Credit / Debit Card" - none of which
     * are in this list, so orders meant to be paid online were written as cash
     * orders and went straight to the restaurant with nothing collected. One
     * of the two orders on the live server (AAA-119) is exactly that. Refusing
     * an unknown method is the difference between a failed order and an order
     * nobody was ever going to be paid for.
     */
    const KNOWN_METHODS = ['cod', 'wallet', 'cashfree', 'razorpay'];
    if (!KNOWN_METHODS.includes(paymentMethod)) {
      return res.status(400).json({
        status: 'error',
        code: 'unknown_payment_method',
        message: `Unsupported payment method: ${paymentMethod}`,
      });
    }

    /*
     * Cash is offered per customer, not to everyone: it is the one method
     * where the platform is owed money after the food has already gone.
     */
    if (paymentMethod === 'cod' && user.codEnabled !== true) {
      return res.status(403).json({
        status: 'error',
        code: 'cod_not_allowed',
        message: 'Cash on delivery is not available on this account.',
      });
    }

    /*
     * Paying with the wallet alone is only possible when the wallet covers the
     * whole bill (money the customer added pays up to 100% of an order). Then
     * the order is paid in full here; otherwise it must go through a gateway
     * or cash, never into the kitchen unpaid.
     */
    const paidByWallet = paymentMethod === 'wallet';
    if (paidByWallet && !(useWallet && Number(bill.total) === 0)) {
      return res.status(400).json({
        status: 'error',
        code: 'wallet_not_enough',
        message: 'Your Reditoe Money does not cover this order. Choose another way to pay the rest.',
      });
    }

    const finalPaymentMethod = paymentMethod;
    const isOnlinePayment = ['cashfree', 'razorpay'].includes(finalPaymentMethod);
    const initialOrderStatus = isOnlinePayment ? 'Payment Pending' : 'Waiting for Confirmation';
    const initialTimelineMessage = isOnlinePayment
      ? 'Order created. Waiting for payment confirmation.'
      : 'Order placed successfully';
    
    // Create order
    const order = new Order({
      userId,
      restaurantId,
      riderId: null, // Explicitly set to null - order not assigned to any rider yet
      items: orderItems,
      subtotal: parseFloat(subtotal.toFixed(2)),
      tax: parseFloat(tax.toFixed(2)),
      gstAndPackaging: parseFloat(gstAndPackaging.toFixed(2)),
      platformFee: parseFloat(platformFee.toFixed(2)),
      deliveryFee: parseFloat(deliveryFee.toFixed(2)),
      distanceKmUsed: distancePricing.distanceKmUsed,
      distanceSource: distancePricing.distanceSource,
      deliveryFeeBreakdown: distancePricing.deliveryFeeBreakdown,
      walletUsed: parseFloat(walletUsed.toFixed(2)),
      tip: parseFloat(finalTip.toFixed(2)),
      packagingFee: parseFloat(finalPackagingFee.toFixed(2)),
      discount: parseFloat(couponResult.discount.toFixed(2)),
      couponCode: couponResult.couponCode,
      /**
       * Whose promotion this was, recorded at the time.
       *
       * Read later when the vendor is settled: a discount the vendor funded
       * comes out of their payout, one the platform funded does not. Copied
       * onto the order rather than looked up from the coupon, because a
       * coupon's terms can change after the order it was used on.
       */
      discountFundedBy: couponResult.fundedBy || 'platform',
      total: roundedTotal,
      status: initialOrderStatus,
      deliveryAddress: withPinQuality(deliveryAddress, user.savedAddresses) || user.savedAddresses[0] || {},
      paymentMethod: finalPaymentMethod,
      paymentStatus: paidByWallet ? 'paid' : 'pending',
      ...(paidByWallet ? { paidAt: new Date() } : {}),
      notes: notes || '',
      timeline: [
        {
          status: initialOrderStatus,
          timestamp: new Date(),
          message: initialTimelineMessage,
        },
      ],
    });

    await order.save();

    if (couponResult.coupon) {
      couponResult.coupon.usedCount = Number(couponResult.coupon.usedCount || 0) + 1;
      couponResult.coupon.redemptionHistory.push({
        orderId: order._id,
        userId,
        restaurantId: restaurant._id,
        discountAmount: couponResult.discount,
      });
      await couponResult.coupon.save();
    }

    if (!isOnlinePayment) void notificationService.announceOrderStatus(order._id, 'order_placed');

    console.log('[OrderCreate] restaurant.owner:', 
      restaurant.owner);
    console.log('[OrderCreate] vendorId being passed:', 
      restaurant.owner ? String(restaurant.owner) : null);
    console.log('[OrderCreate] Full restaurant object keys:', 
      Object.keys(restaurant.toObject ? 
        restaurant.toObject() : restaurant));

    // Paid online: this starts when the payment is confirmed instead.
    if (!isOnlinePayment) void startRadiusDispatch(order._id);

    websocketService.emitOrderLifecycle({
      order,
      eventName: 'order_created',
      source: 'user',
      userId,
      vendorId: restaurant.owner ? String(restaurant.owner) : null,
    });

    // Deduct wallet balance if used: admin credits first, each by its own
    // share, then the customer's own money - the same plan the bill used.
    if (walletUsed > 0) {
      try {
        const walletDoc =
          (await Wallet.findOne({ userId: user._id })) ||
          new Wallet({ userId: user._id, balance: Number(user.walletBalance || 0) });
        const plan = planWalletUse(walletDoc, bill.payableBeforeWallet);
        if (plan.total !== walletUsed) {
          console.warn('[OrderCreate] wallet changed while pricing', { planned: walletUsed, now: plan.total });
        }
        const balanceBefore = Number(walletDoc.balance || 0);
        applyWalletUse(walletDoc, plan);
        await walletDoc.save();
        user.walletBalance = walletDoc.balance;
        await user.save();
        order.walletBreakdown = { fromUser: plan.fromUser, fromAdmin: plan.fromAdmin, lots: plan.lots };
        await order.save();
        // The customer's wallet history. Without this row the balance went
        // down with nothing on the screen to say why.
        await WalletTransaction.create({
          userId: user._id,
          type: 'debit',
          amount: plan.total,
          description: `Paid for order ${order.orderNumber || ''}`.trim(),
          status: 'completed',
          category: 'order_payment',
          balanceBefore,
          balanceAfter: walletDoc.balance,
          orderId: order._id,
          metadata: { source: 'order_created' },
        });
      } catch (walletErr) {
        console.log('Wallet collection update error:', walletErr.message);
      }

      console.log('💰 Wallet deducted:', walletUsed,
        'New balance:', user.walletBalance);
    }

    // CRITICAL: Refresh user session to prevent token expiry issues
    // Touch user document to update updatedAt timestamp (keeps session alive)
    // This ensures the user's session stays valid after order creation
    await user.save({ validateBeforeSave: false });

    
    // Populate order with details for response
    const eta = await computeDynamicEta({
      restaurant,
      userCoordinates: order.deliveryAddress?.coordinates,
    });

    await order.populate('restaurantId', 'name image rating deliveryTime deliveryFee address');
    await order.populate('userId', 'name email phone');
    await order.populate('items.foodItemId', 'name image price');

    // CRITICAL: Ensure valid JSON response with proper structure
    // Convert MongoDB ObjectIds to strings to prevent JSON serialization issues
    const responseData = {
      status: 'success',
      message: 'Order created successfully',
      data: {
        order: {
          id: order._id.toString(),
          _id: order._id.toString(),
          orderNumber: order.orderNumber || null,
          userId: order.userId.toString(),
          restaurantId: order.restaurantId.toString(),
          items: order.items.map(item => ({
            ...(item.toObject ? item.toObject() : item),
            foodItemId: item.foodItemId?._id?.toString() || item.foodItemId?.toString() || item.foodItemId,
          })),
          subtotal: order.subtotal,
          tax: order.tax,
          gstAndPackaging: order.gstAndPackaging || order.tax,
          platformFee: order.platformFee || 0,
          deliveryFee: order.deliveryFee,
          walletUsed: order.walletUsed,
          tip: order.tip || 0,
          packagingFee: order.packagingFee || 0,
          discount: order.discount || 0,
          couponCode: order.couponCode || '',
          total: order.total,
          estimatedDeliveryMinutes: eta.estimatedDeliveryMinutes,
          deliveryTime: eta.deliveryTime,
          etaSource: eta.etaSource,
          etaBreakdown: eta.etaBreakdown,
          status: order.status,
          timeline: order.timeline,
          deliveryAddress: order.deliveryAddress,
          paymentMethod: order.paymentMethod,
          paymentStatus: order.paymentStatus,
          notes: order.notes || '',
          createdAt: order.createdAt,
          updatedAt: order.updatedAt,
        },
        updatedWalletBalance: walletUsed > 0 ? user.walletBalance : undefined,
      },
    };
    
    // Ensure response is sent as valid JSON
    res.status(201).json(responseData);
  } catch (error) {
    // CRITICAL: Ensure error response is also valid JSON
    res.status(error.statusCode || 500).json({
      status: 'error',
      code: error.code,
      message: error.message || 'Failed to create order',
      success: false,
    });
  }
};

/**
 * Withdraws an order whose online payment never completed.
 *
 * DELETE /api/orders/:orderId/pending
 *
 * An online order is written before the customer reaches the gateway, because
 * the gateway charges against an order id. If they cancel the sheet, the card
 * is declined, or the sheet never opens, that row describes an order nobody
 * placed: no restaurant saw it, no rider was assigned, no money moved.
 *
 * Cancelling it would leave a "Cancelled" order in the customer's history for
 * every abandoned payment, which is noise about something that never happened.
 * So it is removed outright, and the coupon it consumed is handed back - the
 * redemption was counted at creation, and a coupon burnt on an order that was
 * never placed would quietly use up a one-per-customer offer. Reditoe Money it
 * used goes back the same way.
 *
 * Unless the money did arrive. A customer can pay in their UPI app and then
 * press back on the payment page, or lose signal before the receipt reaches
 * us; deleting the order then would keep their money and serve no food. So
 * Razorpay is asked first, and a captured payment places the order instead.
 *
 * Deliberately narrow: only the order's owner, only while still unpaid, and
 * only from "Payment Pending". Anything that reached a restaurant goes through
 * the ordinary cancellation route instead, which keeps its record and refunds.
 */
export const abandonPendingOrder = async (req, res) => {
  try {
    const userId = req.user?._id || req.user?.id;
    const { orderId } = req.params;

    const order = await Order.findById(orderId);
    if (!order) {
      return res.status(404).json({ status: 'error', message: 'Order not found' });
    }
    if (order.userId.toString() !== userId.toString()) {
      return res.status(403).json({ status: 'error', message: 'Not authorized' });
    }
    if (order.status !== 'Payment Pending' || order.paymentStatus === 'paid') {
      return res.status(400).json({
        status: 'error',
        message: 'This order has already been placed and cannot be withdrawn here.',
      });
    }

    const captured = await capturedPaymentFor(order);
    if (captured) {
      await settleOrderPayment({
        razorpayOrderId: order.razorpayOrderId,
        razorpayPaymentId: captured.id,
        source: 'abandon_check',
      });
      return res.json({
        status: 'success',
        message: 'Your payment was received and the order is placed.',
        data: { paid: true, orderId: String(order._id) },
      });
    }

    // Only while it is still unpaid: a payment reported in this same moment
    // wins, and two withdrawals cannot both hand the money back.
    const removed = await Order.findOneAndDelete({
      _id: order._id,
      status: 'Payment Pending',
      paymentStatus: { $ne: 'paid' },
    });
    if (!removed) {
      return res.status(400).json({
        status: 'error',
        message: 'This order has already been placed and cannot be withdrawn here.',
      });
    }

    if (removed.couponCode) {
      await Coupon.updateOne(
        { code: removed.couponCode },
        {
          $inc: { usedCount: -1 },
          $pull: { redemptionHistory: { orderId: removed._id } },
        }
      );
    }

    if (Number(removed.walletUsed) > 0) {
      const walletDoc =
        (await Wallet.findOne({ userId: removed.userId })) ||
        new Wallet({ userId: removed.userId, balance: 0 });
      returnWalletUse(walletDoc, removed.walletBreakdown, removed.walletUsed);
      await walletDoc.save();
      await User.updateOne({ _id: removed.userId }, { $set: { walletBalance: walletDoc.balance } });
      // The order never happened, so neither did the payment towards it.
      await WalletTransaction.deleteOne({
        orderId: removed._id,
        type: 'debit',
        'metadata.source': 'order_created',
      });
    }

    return res.json({ status: 'success', message: 'Pending order withdrawn' });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: error.message || 'Failed to withdraw the pending order',
    });
  }
};

// Get user's orders - GET /api/orders/my-orders
export const getMyOrders = async (req, res) => {
  try {
    const userId = req.user?._id || req.user?.id;
    if (!userId) {
      return res.status(401).json({
        status: 'error',
        message: 'User authentication required',
      });
    }

    /*
     * An online-payment order is written before the customer is sent to
     * Razorpay, because the gateway needs an order id to attach the payment
     * to. Until that payment succeeds the order is not a real order: the
     * restaurant never sees it and nobody is cooking. Showing it here made
     * customers believe an abandoned or failed payment had still placed an
     * order. The vendor and admin lists already excluded it; this one didn't.
     */
    const orders = await Order.find({ userId, status: { $ne: 'Payment Pending' } })
      .populate('restaurantId', 'name image rating deliveryTime deliveryFee address phone currentPrepTimeMinutes deliveryBufferMinutes')
      .populate('riderId', 'name phone rating currentRating image profileImage')
      .populate('items.foodItemId', 'name image price')
      .sort({ createdAt: -1 });
    const formattedOrders = await Promise.all(orders.map(async (order) => {
      const eta = await computeDynamicEta({
        restaurant: order.restaurantId,
        userCoordinates: order.deliveryAddress?.coordinates,
      });

      return {
        id: order._id,
        _id: order._id,
        orderNumber: order.orderNumber || deriveOrderNumberFromId(order._id),
        orderId: order.orderNumber || deriveOrderNumberFromId(order._id),
        restaurantId: order.restaurantId,
        riderId: order.riderId,
        items: order.items,
        subtotal: order.subtotal,
        tax: order.tax,
        gstAndPackaging: order.gstAndPackaging || order.tax,
        platformFee: order.platformFee || 0,
        deliveryFee: order.deliveryFee,
        distanceKmUsed: order.distanceKmUsed || 0,
        distanceSource: order.distanceSource,
        deliveryFeeBreakdown: order.deliveryFeeBreakdown,
        walletUsed: order.walletUsed,
        tip: order.tip || 0,
        packagingFee: order.packagingFee || 0,
        discount: order.discount || 0,
        couponCode: order.couponCode || '',
        total: order.total,
        estimatedDeliveryMinutes: eta.estimatedDeliveryMinutes,
        deliveryTime: eta.deliveryTime,
        etaSource: eta.etaSource,
        etaBreakdown: eta.etaBreakdown,
        status: order.status,
        timeline: order.timeline,
        deliveryAddress: order.deliveryAddress,
        paymentMethod: order.paymentMethod,
        paymentStatus: order.paymentStatus,
        notes: order.notes,
        /*
         * What the customer may still do with this order, decided here rather
         * than guessed in the app. The rules are the ones the cancel endpoint
         * enforces, so the button the app shows and the answer it gets back
         * cannot disagree.
         */
        canCancel: ['Payment Pending', 'Waiting for Confirmation'].includes(order.status),
        // A cancellation is refunded only if money was actually taken.
        refundOnCancel: order.paymentStatus === 'paid',
        // Once it is out for delivery the way to get money back is to raise a
        // refund against the delivered order, not to cancel it.
        canRequestRefund:
          order.paymentStatus === 'paid' &&
          ['Delivered', 'Cancelled'].includes(order.status),
        createdAt: order.createdAt,
        updatedAt: order.updatedAt,
      };
    }));

    res.status(200).json({
      status: 'success',
      data: {
        orders: formattedOrders,
      },
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: error.message || 'Failed to fetch orders',
    });
  }
};

export const cancelOrder = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { reason } = req.body;
    const userId = req.user.id;

    if (!mongoose.Types.ObjectId.isValid(orderId)) {
      return res.status(400).json({ success: false, message: 'Invalid order ID' });
    }

    const order = await Order.findById(orderId);

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found',
      });
    }

    // Only allow cancellation if order belongs to user
    if (order.userId.toString() !== userId.toString()) {
      return res.status(403).json({
        success: false,
        message: 'Not authorized to cancel this order',
      });
    }

    // Only cancel if payment pending or waiting
    const cancellableStatuses = [
      'Payment Pending',
      'Waiting for Confirmation',
    ];

    if (!cancellableStatuses.includes(order.status)) {
      return res.status(400).json({
        success: false,
        message: `Order cannot be cancelled in ${order.status} status`,
      });
    }

    /*
     * A cancelled order that was paid for is owed a refund.
     *
     * This marked every cancellation 'failed', including orders the customer
     * had already paid for - the record then said the payment never went
     * through while the money sat with the gateway, and nothing was ever
     * raised to give it back. An unpaid order really did fail, and still
     * reads that way.
     */
    const wasPaid = order.paymentStatus === 'paid';

    const updatedOrder = await Order.findByIdAndUpdate(
      orderId,
      {
        // Always 'Cancelled'. This used to take whatever status the request
        // named, so a customer could move their own order to 'Delivered'.
        status: 'Cancelled',
        paymentStatus: wasPaid ? 'paid' : 'failed',
        cancelledBy: req.user._id,
        cancellationReason: String(reason || 'Cancelled by user').slice(0, 200),
        $push: {
          timeline: {
            status: 'Cancelled',
            timestamp: new Date(),
            message: reason || 'Order cancelled by user',
          },
        },
      },
      { new: true }
    );

    await announceCancelled(updatedOrder);
    // An order still waiting for its payment was never shown to the restaurant.
    if (order.status !== 'Payment Pending') {
      void notificationService.announceOrderStatus(order._id, 'order_cancelled', { by: 'customer' });
    }

    // The restaurant, the admin console and the customer's own screens hear
    // about it at once instead of on their next poll.
    try {
      const restaurant = await Restaurant.findById(order.restaurantId).select('name address owner');
      websocketService.emitOrderLifecycle({
        order: updatedOrder,
        eventName: 'order_cancelled',
        source: 'customer',
        userId: String(order.userId),
        vendorId: restaurant?.owner ? String(restaurant.owner) : null,
        restaurant,
      });
    } catch (err) {
      console.error('[CustomerCancelBroadcastError]', err?.message || err);
    }

    /*
     * Reditoe Money the order used goes straight back: each Reditoe credit to
     * the credit it came from, the rest as the customer's own money. It never
     * left the platform, so there is nothing for anyone to approve, and an
     * order paid wholly from the wallet would otherwise refund nothing.
     */
    let walletReturned = 0;
    if (Number(order.walletUsed) > 0 && !order.walletBreakdown?.returnedAt) {
      try {
        const walletDoc =
          (await Wallet.findOne({ userId: order.userId })) ||
          new Wallet({ userId: order.userId, balance: 0 });
        const before = Number(walletDoc.balance || 0);
        walletReturned = returnWalletUse(walletDoc, order.walletBreakdown, order.walletUsed);
        await walletDoc.save();
        await User.updateOne({ _id: order.userId }, { $set: { walletBalance: walletDoc.balance } });
        await Order.updateOne({ _id: order._id }, { $set: { 'walletBreakdown.returnedAt': new Date() } });
        await WalletTransaction.create({
          userId: order.userId,
          type: 'credit',
          amount: walletReturned,
          description: `Returned from cancelled order ${order.orderNumber || ''}`.trim(),
          status: 'completed',
          category: 'refund',
          balanceBefore: before,
          balanceAfter: walletDoc.balance,
          orderId: order._id,
          metadata: { source: 'order_cancelled' },
        });
      } catch (walletErr) {
        console.error('[cancelOrder] wallet return failed:', walletErr?.message || walletErr);
      }
    }

    let refundRaised = null;
    // The part paid by gateway or cash is what a person has to refund.
    if (wasPaid && Number(order.total) > 0) {
      // Raised, not granted: it joins the admin panel's Refund Requests like
      // any other, and a person decides. Nothing is paid out here.
      const existing = await Refund.findOne({ orderId: order._id });
      if (!existing) {
        refundRaised = await Refund.create({
          orderId: order._id,
          userId: order.userId,
          refundAmount: Number(order.total),
          refundReason: `Order cancelled: ${reason || 'cancelled by customer'}`,
          refundStatus: 'pending',
          refundMethod: order.paymentMethod === 'wallet' ? 'wallet' : 'original_payment',
          refundTimeline: [
            {
              status: 'requested',
              timestamp: new Date(),
              message: `Raised automatically when the order was cancelled: ₹${order.total}`,
              updatedBy: order.userId,
            },
          ],
        });
      } else {
        refundRaised = existing;
      }
    }

    return res.json({
      success: true,
      message: wasPaid
        ? 'Order cancelled. A refund has been raised and will be reviewed.'
        : 'Order cancelled successfully',
      data: {
        order: updatedOrder,
        refund: refundRaised
          ? { id: refundRaised._id, refundId: refundRaised.refundId, amount: refundRaised.refundAmount }
          : null,
      },
    });
  } catch (error) {
    console.error('Cancel order error:', error);
    return res.status(500).json({
      success: false,
      message: 'Failed to cancel order',
    });
  }
};


// Process refund - POST /api/orders/:orderId/refund
export const processRefund = async (req, res) => {
  try {
    const { orderId } = req.params;
    const { amount, reason, refundWallet = false } = req.body;
    const adminId = req.user._id;

    if (!amount || amount <= 0) {
      return res.status(400).json({
        status: 'error',
        message: 'Refund amount must be greater than 0',
      });
    }

    if (!reason || !reason.trim()) {
      return res.status(400).json({
        status: 'error',
        message: 'Refund reason is required',
      });
    }

    // Find order
    const order = await Order.findById(orderId).populate('userId');
    if (!order) {
      return res.status(404).json({
        status: 'error',
        message: 'Order not found',
      });
    }

    if (order.paymentStatus !== 'paid') {
      return res.status(400).json({
        status: 'error',
        message: 'Cannot refund unpaid order',
      });
    }

    // Find payment log
    const paymentLog = await PaymentLog.findOne({ orderId });
    if (!paymentLog) {
      return res.status(404).json({
        status: 'error',
        message: 'Payment log not found',
      });
    }

    // Check if refund already exists
    const existingRefund = await RefundLog.findOne({
      orderId,
      status: { $in: ['initiated', 'processed'] }
    });

    if (existingRefund) {
      return res.status(400).json({
        status: 'error',
        message: 'Refund already processed for this order',
      });
    }

    // For now, create refund log and update order
    const refundId = `refund_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

    // Create refund log
    const refundLog = new RefundLog({
      orderId,
      paymentId: paymentLog.paymentId,
      refundId,
      amount,
      reason: reason.trim(),
      processedBy: adminId,
      status: 'processed', // Auto-process for now
      processedAt: new Date(),
      metadata: {
        refundWallet,
        originalAmount: paymentLog.amount,
      }
    });

    await refundLog.save();

    // Update order
    order.paymentStatus = 'refunded';
    order.status = 'Refunded';
    order.timeline.push({
      status: 'Refunded',
      timestamp: new Date(),
      message: `Refund of ₹${amount} processed: ${reason}`,
    });
    await order.save();

    // Refund to wallet if requested
    if (refundWallet && order.userId) {
      const user = await User.findById(order.userId);
      if (user) {
        user.walletBalance += amount;
        await user.save();

        refundLog.walletRefunded = amount;
        await refundLog.save();
      }
    }
    res.status(200).json({
      status: 'success',
      message: 'Refund processed successfully',
      data: {
        refundId,
        amount,
        status: 'processed',
        walletRefunded: refundLog.walletRefunded,
      }
    });

  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: error.message || 'Refund processing failed',
    });
  }
};

// Get refund history - GET /api/orders/:orderId/refunds
export const getRefundHistory = async (req, res) => {
  try {
    const { orderId } = req.params;

    const refunds = await RefundLog.find({ orderId })
      .populate('processedBy', 'name email')
      .sort({ createdAt: -1 });

    res.status(200).json({
      status: 'success',
      data: {
        refunds: refunds.map(refund => ({
          refundId: refund.refundId,
          amount: refund.amount,
          status: refund.status,
          reason: refund.reason,
          processedBy: refund.processedBy?.name || 'System',
          processedAt: refund.processedAt,
          walletRefunded: refund.walletRefunded,
          failureReason: refund.failureReason,
        }))
      }
    });

  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: error.message || 'Failed to fetch refund history',
    });
  }
};
