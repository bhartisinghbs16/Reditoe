/**
 * Alerts on the delivery partner's phone.
 *
 * An order request goes out as a data message, not a plain notification: the
 * app's notification library then draws it with Accept and Reject buttons,
 * which Android does not allow on a message it displays by itself.
 */
import Restaurant from '../models/Restaurant.js';
import pushNotificationService from './pushNotificationService.js';
import { riderEarningFor } from './riderEarningsService.js';

/** Must match the ids in the delivery app's src/lib/push.ts. */
const REQUEST_CHANNEL = 'order_requests';
const REQUEST_CATEGORY = 'order_request';

const requestTag = (orderId) => `order-request-${orderId}`;
const rupees = (amount) => `₹${Number(amount).toFixed(2).replace(/\.00$/, '')}`;

const restaurantName = async (order, restaurant) => {
  const known = restaurant?.name || order.restaurantId?.name;
  if (known) return known;
  const found = await Restaurant.findById(order.restaurantId).select('name').lean();
  return found?.name || 'Restaurant';
};

const settle = (riderIds, send) =>
  Promise.allSettled((riderIds || []).map((id) => send(String(id))));

/** "₹40 delivery · Punjabi Tadka" with the seconds left to answer. */
export const pushOrderRequest = async (order, riderIds, { restaurant, expiresAt = null, assigned = false } = {}) => {
  if (!riderIds?.length) return;
  try {
    const name = await restaurantName(order, restaurant);
    const earning = riderEarningFor(order);
    const seconds = expiresAt
      ? Math.max(1, Math.round((new Date(expiresAt).getTime() - Date.now()) / 1000))
      : null;
    await settle(riderIds, (id) =>
      pushNotificationService.sendToUser(
        id,
        {
          title: `${rupees(earning)} delivery earning`,
          body: assigned
            ? `Pickup: ${name}. Assigned to you by Reditoe, please accept or reject.`
            : `Pickup: ${name}. ${seconds} seconds to accept.`,
        },
        {
          type: 'order_request',
          orderId: String(order._id),
          restaurantName: name,
          earning,
          assigned,
          expiresAt: expiresAt ? new Date(expiresAt).toISOString() : '',
        },
        {
          interactive: true,
          channelId: REQUEST_CHANNEL,
          categoryId: REQUEST_CATEGORY,
          tag: requestTag(order._id),
          // An offer that has run out must not ring when the phone reconnects.
          ttlMs: seconds ? seconds * 1000 : 60 * 60 * 1000,
        }
      )
    );
  } catch (error) {
    console.error('[RiderRequestPush]', error?.message || error);
  }
};

/** Takes the request off the phones of everybody who can no longer have it. */
export const pushRequestClosed = async (orderId, riderIds) => {
  await settle(riderIds, (id) =>
    pushNotificationService.sendToUser(
      id,
      null,
      { type: 'order_request_closed', orderId: String(orderId), tag: requestTag(orderId) },
      { ttlMs: 60_000 }
    )
  );
};

/** A cancelled order leaves every phone it was on. */
export const announceCancelled = async (order) => {
  await pushRequestClosed(order._id, order.candidateRiderIds);
  await pushOrderUpdate(
    order._id,
    order.riderId,
    'Order cancelled',
    `Order ${order.orderNumber || ''} was cancelled. You do not need to deliver it.`
  );
};

/** An ordinary line about an order the partner already has. */
export const pushOrderUpdate = async (orderId, riderId, title, body) => {
  if (!riderId) return;
  await settle([riderId], (id) =>
    pushNotificationService.sendToUser(
      id,
      { title, body },
      { type: 'order_update', orderId: String(orderId) },
      { channelId: 'orders' }
    )
  );
};
