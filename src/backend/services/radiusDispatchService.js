/**
 * Finding a delivery partner as soon as an order is placed.
 *
 * The request goes to every available partner within 1 km of the restaurant.
 * If nobody accepts in a minute it goes to everyone within 2 km, then 3, 4 and
 * 5, a minute each, always leaving out those who rejected it. The first to
 * accept has it and it disappears for the rest. When the 5 km minute runs out
 * too, the admin panel is alerted so that somebody can be assigned by hand.
 *
 * This runs ahead of the existing dispatch, which is unchanged: an order that
 * is Ready with nobody on it, and no round still running, is dispatched the
 * way it always was (riderDispatchService.js).
 *
 * Rounds are advanced by a timer in server.js. Each step is one conditional
 * update, so two server processes cannot run the same round twice.
 */
import Order from '../models/Order.js';
import User from '../models/User.js';
import Notification from '../models/Notification.js';
import notificationService from './notificationService.js';
import { triggerAutoDispatchForReadyOrder, distanceKmBetween, riderPoint } from './riderDispatchService.js';
import { OFFERABLE_STATUSES, pointOf } from './riderStageService.js';
import { pushOrderRequest, pushRequestClosed } from './riderPushService.js';

export const RADII_KM = [1, 2, 3, 4, 5];
export const ROUND_MS = 60_000;

/** Older orders are not swept up, so a deploy does not re-offer stale ones. */
const START_WINDOW_MS = 30 * 60_000;

const BEFORE_READY = OFFERABLE_STATUSES.filter((status) => status !== 'Ready');

const partnersWithin = async (centre, radiusKm, declined) => {
  const excluded = new Set((declined || []).map(String));
  const riders = await User.find({
    role: 'rider',
    isOnline: true,
    isBlocked: { $ne: true },
    status: 'active',
  }).select('_id name currentLocation');

  return riders
    .map((rider) => ({ rider, at: riderPoint(rider) }))
    .filter(({ rider, at }) => at && !excluded.has(String(rider._id)))
    .map(({ rider, at }) => ({ rider, distanceKm: distanceKmBetween(centre, at) }))
    .filter(({ distanceKm }) => distanceKm <= radiusKm)
    .sort((a, b) => a.distanceKm - b.distanceKm);
};

const WHY = {
  no_partner_within_5km: 'No delivery partner within 5 km accepted it.',
  restaurant_location_missing:
    'The restaurant has no map location saved, so no delivery partner could be asked.',
};

/** One line in the admin panel's notifications, linked to the order. */
const alertAdmin = async (order, reason) => {
  try {
    const now = new Date();
    await Notification.create({
      title: `Order #${order.orderNumber || String(order._id).slice(-6)} needs a delivery partner`,
      message: `${order.restaurantId?.name || 'Restaurant'}: ${WHY[reason] || WHY.no_partner_within_5km} Please assign one manually.`,
      type: 'ALERT',
      recipient: 'ADMIN',
      orderId: order._id,
      isSent: true,
      sentAt: now,
    });
  } catch (error) {
    console.error('[RadiusDispatchAdminAlert]', error?.message || error);
  }
};

/** Orders whose rounds ran out and that still have nobody. Leaves the list once assigned. */
export const ordersNeedingPartner = async () => {
  const orders = await Order.find({
    'radiusDispatch.failedAt': { $ne: null },
    riderId: null,
    status: { $in: OFFERABLE_STATUSES },
  })
    .select('orderNumber status radiusDispatch.failedAt dispatchFailureReason restaurantId createdAt')
    .populate('restaurantId', 'name')
    .sort({ 'radiusDispatch.failedAt': -1 })
    .limit(50);
  return orders.map((order) => ({
    id: String(order._id),
    orderNumber: order.orderNumber,
    restaurantName: order.restaurantId?.name || 'Restaurant',
    status: order.status,
    failedAt: order.radiusDispatch.failedAt,
    createdAt: order.createdAt,
  }));
};

const finish = async (order, reason) => {
  const closed = await Order.findOneAndUpdate(
    { _id: order._id, riderId: null, 'radiusDispatch.state': order.radiusDispatch?.state ?? null },
    {
      $set: {
        'radiusDispatch.state': 'done',
        'radiusDispatch.failedAt': new Date(),
        dispatchState: 'expired',
        dispatchFailureReason: reason,
        candidateRiderIds: [],
      },
    },
    { new: true }
  );
  if (!closed) return;
  await alertAdmin(order, reason);
  await pushRequestClosed(order._id, order.candidateRiderIds);
  // Already cooked: hand over to the usual dispatch now rather than on a poll.
  if (closed.status === 'Ready') {
    await triggerAutoDispatchForReadyOrder(closed, order.restaurantId);
  }
};

/** Sends round `round` of an order whose restaurant is populated. */
const runRound = async (order, round, now) => {
  const centre = pointOf(order.restaurantId?.address?.coordinates);
  if (!centre) {
    await finish(order, 'restaurant_location_missing');
    return null;
  }

  const radiusKm = RADII_KM[round - 1];
  const nearby = await partnersWithin(centre, radiusKm, order.declinedRiderIds);
  const expiresAt = new Date(now.getTime() + ROUND_MS);

  const claimed = await Order.findOneAndUpdate(
    {
      _id: order._id,
      riderId: null,
      status: { $in: OFFERABLE_STATUSES },
      ...(round === 1
        ? { 'radiusDispatch.state': null }
        : { 'radiusDispatch.state': 'running', 'radiusDispatch.round': round - 1 }),
    },
    {
      $set: {
        'radiusDispatch.state': 'running',
        'radiusDispatch.round': round,
        'radiusDispatch.failedAt': null,
        dispatchState: 'pending',
        dispatchStartedAt: now,
        dispatchExpiresAt: expiresAt,
        dispatchRadiusKmUsed: radiusKm,
        candidateRiderIds: nearby.map(({ rider }) => rider._id),
        dispatchFailureReason: nearby.length ? null : 'no_nearby_riders',
      },
      $addToSet: { 'radiusDispatch.offeredTo': { $each: nearby.map(({ rider }) => rider._id) } },
    },
    { new: false }
  );
  if (!claimed) return null;

  // Somebody may have rejected it between the read above and the update.
  const declined = new Set((claimed.declinedRiderIds || []).map(String));
  const told = nearby.filter(({ rider }) => !declined.has(String(rider._id)));
  const seen = new Set((claimed.radiusDispatch?.offeredTo || []).map(String));

  await pushOrderRequest(
    order,
    told.map(({ rider }) => rider._id),
    { restaurant: order.restaurantId, expiresAt }
  );
  // One line in the notification list per order, however many rounds it takes.
  await Promise.allSettled(
    told
      .filter(({ rider }) => !seen.has(String(rider._id)))
      .map(({ rider, distanceKm }) =>
        notificationService.storeNotification(
          String(rider._id),
          {
            title: 'New Order Request',
            body: `${order.restaurantId?.name || 'A restaurant'}, ${distanceKm.toFixed(1)} km away. Tap to accept.`,
            type: 'order',
            data: { orderId: String(order._id), type: 'nearby_order_request' },
          },
          'DeliveryBoy'
        )
      )
  );
  return { round, radiusKm, offeredTo: told.length };
};

const withRestaurant = (query) => query.populate('restaurantId', 'name address');

/** Called when an order is placed or its payment goes through. Never throws. */
export const startRadiusDispatch = async (orderId, now = new Date()) => {
  try {
    const order = await withRestaurant(
      Order.findOne({
        _id: orderId,
        riderId: null,
        status: { $in: BEFORE_READY },
        'radiusDispatch.state': null,
      })
    );
    return order ? await runRound(order, 1, now) : null;
  } catch (error) {
    console.error('[RadiusDispatchStart]', error?.message || error);
    return null;
  }
};

/** One turn of the timer: start what nobody started, widen what ran out. */
export const advanceRadiusDispatches = async (now = new Date()) => {
  const waiting = await withRestaurant(
    Order.find({
      status: { $in: BEFORE_READY },
      riderId: null,
      'radiusDispatch.state': null,
      createdAt: { $gte: new Date(now.getTime() - START_WINDOW_MS) },
    }).limit(50)
  );
  const due = await withRestaurant(
    Order.find({
      'radiusDispatch.state': 'running',
      dispatchExpiresAt: { $lte: now },
      riderId: null,
      status: { $in: OFFERABLE_STATUSES },
    }).limit(50)
  );

  for (const order of [...waiting, ...due]) {
    try {
      const next = (order.radiusDispatch?.round || 0) + 1;
      if (next > RADII_KM.length) await finish(order, 'no_partner_within_5km');
      else await runRound(order, next, now);
    } catch (error) {
      console.error('[RadiusDispatchRound]', error?.message || error);
    }
  }
};

export const startRadiusDispatchTimer = (everyMs = 5_000) => {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await advanceRadiusDispatches();
    } catch (error) {
      console.error('[RadiusDispatchTimer]', error?.message || error);
    } finally {
      busy = false;
    }
  }, everyMs);
  timer.unref?.();
  return timer;
};
