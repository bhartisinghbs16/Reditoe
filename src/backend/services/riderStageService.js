/**
 * What a delivery partner has done with an order, step by step.
 *
 *   assigned    the admin gave it to them; they have not answered yet
 *   accepted    they said yes and are heading to the restaurant
 *   picked_up   they pressed Pickup Done
 *   on_the_way  they pressed On the Way
 *   delivered   they confirmed the delivery
 *
 * The order keeps its single `status` for the other apps ('OnWay' covers both
 * steps after the pickup). `riderStages` holds the moment each step was
 * recorded, and nothing moves to a step without the one before it.
 */
import mongoose from 'mongoose';
import Order from '../models/Order.js';
import riderBatchService from './riderBatchService.js';
import { processRiderEarnings } from './riderEarningsService.js';
import { processReferralOnDeliveredOrder } from './referralService.js';
import IncentiveService from './incentiveService.js';

/** The kitchen still has the food, so a partner can be found for it. */
export const OFFERABLE_STATUSES = [
  'Waiting for Confirmation',
  'Order Confirmed',
  'In Progress',
  'Processing',
  'Ready',
];

export const awaitingAnswer = (order) =>
  Boolean(order?.riderId) && order.riderAcceptance === 'pending';

export const riderStageOf = (order) => {
  if (!order) return null;
  if (order.status === 'Delivered') return 'delivered';
  if (order.status === 'Cancelled') return 'cancelled';
  if (!order.riderId) return 'offered';
  if (awaitingAnswer(order)) return 'assigned';
  if (order.status !== 'OnWay') return 'accepted';
  return order.riderStages?.onTheWayAt ? 'on_the_way' : 'picked_up';
};

/** The time of each step, falling back to what orders recorded before this existed. */
export const riderStageTimes = (order) => {
  const last = (status) =>
    [...(order.timeline || [])].reverse().find((entry) => entry.status === status)?.timestamp;
  const stages = order.riderStages || {};
  return {
    assignedAt: stages.assignedAt || order.assignedAt || null,
    acceptedAt:
      stages.acceptedAt || (order.riderId && !awaitingAnswer(order) ? order.assignedAt : null) || null,
    pickedUpAt: stages.pickedUpAt || order.pickupVerification?.verifiedAt || null,
    onTheWayAt: stages.onTheWayAt || null,
    deliveredAt:
      stages.deliveredAt || (order.status === 'Delivered' ? last('Delivered') : null) || null,
  };
};

/** A usable point, or null. 0,0 is what an unset position looks like. */
export const pointOf = (coordinates) => {
  if (coordinates?.latitude == null || coordinates?.longitude == null) return null;
  const latitude = Number(coordinates.latitude);
  const longitude = Number(coordinates.longitude);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return null;
  if (Math.abs(latitude) < 0.0001 && Math.abs(longitude) < 0.0001) return null;
  return { latitude, longitude };
};

const refuse = (message, statusCode = 409) =>
  Object.assign(new Error(message), { statusCode });

const loadFor = async (orderId, riderId) => {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw refuse('Invalid order ID', 400);
  const order = await Order.findById(orderId);
  if (!order) throw refuse('Order not found', 404);
  if (!order.riderId || String(order.riderId) !== String(riderId)) {
    throw refuse('This order is not assigned to you.', 403);
  }
  if (awaitingAnswer(order)) throw refuse('Accept the order first.');
  return order;
};

/**
 * Writes one step, only if the order is still where it was read.
 * Returns the updated order, or null when something else moved it meanwhile.
 */
const record = (order, where, set, timeline) =>
  Order.findOneAndUpdate(
    { _id: order._id, riderId: order.riderId, ...where },
    { $set: set, $push: { timeline } },
    { new: true }
  );

export const markPickedUp = async (orderId, riderId) => {
  const order = await loadFor(orderId, riderId);
  if (order.status === 'OnWay') return { order, already: true };
  if (order.status !== 'Ready') {
    throw refuse(
      order.status === 'Delivered' || order.status === 'Cancelled'
        ? `This order is already ${order.status}.`
        : 'The restaurant has not marked this order ready yet.'
    );
  }
  const now = new Date();
  const updated = await record(
    order,
    { status: 'Ready' },
    {
      status: 'OnWay',
      'riderStages.pickedUpAt': now,
      'pickupVerification.verifiedAt': now,
      'pickupVerification.verifiedBy': riderId,
      'pickupVerification.method': 'rider',
    },
    { status: 'OnWay', timestamp: now, message: 'Pickup done by the delivery partner' }
  );
  if (!updated) throw refuse('This order was just updated. Please refresh.');
  return { order: updated };
};

export const markOnTheWay = async (orderId, riderId) => {
  const order = await loadFor(orderId, riderId);
  if (order.status !== 'OnWay') {
    throw refuse(
      order.status === 'Delivered' || order.status === 'Cancelled'
        ? `This order is already ${order.status}.`
        : 'Mark Pickup Done first.'
    );
  }
  if (order.riderStages?.onTheWayAt) return { order, already: true };
  const now = new Date();
  const updated = await record(
    order,
    { status: 'OnWay' },
    { 'riderStages.onTheWayAt': now },
    { status: 'OnWay', timestamp: now, message: 'Delivery partner is on the way to the customer' }
  );
  if (!updated) throw refuse('This order was just updated. Please refresh.');
  return { order: updated };
};

export const markDelivered = async (orderId, riderId) => {
  const order = await loadFor(orderId, riderId);
  if (order.status === 'Delivered') return { order, already: true };
  if (order.status === 'Cancelled') throw refuse('This order is already Cancelled.');
  if (order.status !== 'OnWay') throw refuse('Mark Pickup Done first.');
  if (!order.riderStages?.onTheWayAt) throw refuse('Mark On the Way first.');

  const now = new Date();
  const updated = await record(
    order,
    { status: 'OnWay' },
    { status: 'Delivered', 'riderStages.deliveredAt': now },
    { status: 'Delivered', timestamp: now, message: 'Delivery confirmed by the delivery partner' }
  );
  if (!updated) throw refuse('This order was just updated. Please refresh.');
  await settleDelivery(updated);
  return { order: updated };
};

/**
 * Everything a finished delivery sets off: the partner's earning, referral and
 * incentive progress, and the next stop moving up. Each on its own, so one
 * failing cannot undo the delivery or cost the partner the rest.
 */
export const settleDelivery = async (order) => {
  const step = async (name, run) => {
    try {
      await run();
    } catch (error) {
      console.error(`[DeliverySettle:${name}]`, error?.message || error);
    }
  };
  await step('earnings', () => processRiderEarnings(order._id));
  await step('referral', () => processReferralOnDeliveredOrder(order));
  await step('incentive', () => IncentiveService.updateProgressOnOrder(order.riderId, order));
  await step('run', () => riderBatchService.closeStop(order));
};
