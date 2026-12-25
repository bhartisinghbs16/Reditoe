/**
 * Messages the admin sends to many people at once: the Push Notifications
 * screen and marketing campaigns.
 *
 * Both used to stop at the database. "Send" only stamped the record as sent,
 * and a campaign rolled a random number to decide whether each push had
 * "worked", for an audience query on a field accounts do not have, so it
 * matched nobody. Everything here goes through the same push, inbox and email
 * services the order updates use, and counts what those report back.
 */
import mongoose from 'mongoose';
import Campaign from '../models/Campaign.js';
import Coupon from '../models/Coupon.js';
import Notification from '../models/Notification.js';
import Order from '../models/Order.js';
import User from '../models/User.js';
import notificationService from './notificationService.js';
import pushNotificationService from './pushNotificationService.js';
import { sendEmail } from './emailService.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A customer counts as new for this long after signing up. */
export const NEW_CUSTOMER_DAYS = 30;
const BATCH = 25;
/**
 * How late a scheduled message may still go out. One the server missed by more
 * than this, because it was down or was scheduled before sending worked, is
 * left alone: a dinner offer from last month must not arrive today.
 */
const LATEST_MS = DAY_MS;

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const daysAgo = (days) => new Date(Date.now() - days * DAY_MS);

const CUSTOMERS = { role: 'user', status: { $ne: 'inactive' } };
const VENDORS = { role: 'vendor', status: { $ne: 'inactive' } };
const RIDERS = { role: 'rider', status: { $ne: 'inactive' }, isBlocked: { $ne: true } };

/** Who a notification's `recipient` stands for. */
const RECIPIENT_FILTERS = {
  ALL: { $or: [CUSTOMERS, VENDORS, RIDERS] },
  CUSTOMERS,
  NEW_CUSTOMERS: () => ({ ...CUSTOMERS, createdAt: { $gte: daysAgo(NEW_CUSTOMER_DAYS) } }),
  EXISTING_CUSTOMERS: () => ({ ...CUSTOMERS, createdAt: { $lt: daysAgo(NEW_CUSTOMER_DAYS) } }),
  VENDORS,
  RIDERS,
};

const PEOPLE_FIELDS = '_id name email role';

export const peopleFor = async (recipient) => {
  const filter = RECIPIENT_FILTERS[recipient];
  if (!filter) return [];
  return User.find(typeof filter === 'function' ? filter() : filter).select(PEOPLE_FIELDS).lean();
};

/** The filter behind a campaign's targeting. Campaigns go to customers. */
const targetingFilter = async (targeting = {}) => {
  if (targeting.specificUsers?.length) return { _id: { $in: targeting.specificUsers } };

  const and = [CUSTOMERS];

  const cities = (targeting.cities || []).map((city) => String(city).trim()).filter(Boolean);
  if (cities.length) {
    const names = cities.map((city) => new RegExp(`^\\s*${escapeRegex(city)}\\s*$`, 'i'));
    and.push({ $or: [{ city: { $in: names } }, { 'savedAddresses.city': { $in: names } }] });
  }

  const types = targeting.userTypes || [];
  const typeFilters = [
    types.includes('new') && { createdAt: { $gte: daysAgo(NEW_CUSTOMER_DAYS) } },
    types.includes('existing') && { createdAt: { $lt: daysAgo(NEW_CUSTOMER_DAYS) } },
    types.includes('inactive') && { lastActiveAt: { $lt: daysAgo(90) } },
  ].filter(Boolean);
  if (typeFilters.length) and.push({ $or: typeFilters });

  const { minOrders, maxOrders, lastOrderDays } = targeting.orderHistory || {};
  if (minOrders || lastOrderDays) {
    const buyers = await Order.aggregate([
      { $match: { status: 'Delivered' } },
      { $group: { _id: '$userId', orders: { $sum: 1 }, last: { $max: '$createdAt' } } },
      {
        $match: {
          orders: { $gte: Number(minOrders) || 1, ...(maxOrders ? { $lte: Number(maxOrders) } : {}) },
          ...(lastOrderDays ? { last: { $gte: daysAgo(Number(lastOrderDays)) } } : {}),
        },
      },
    ]);
    and.push({ _id: { $in: buyers.map((row) => row._id) } });
  } else if (maxOrders === 0) {
    and.push({ _id: { $nin: await Order.distinct('userId', { status: 'Delivered' }) } });
  }

  const excluded = [...(targeting.excludeUsers || [])];
  if (targeting.excludeCouponCode) {
    const coupon = await Coupon.findOne({ code: String(targeting.excludeCouponCode).trim().toUpperCase() })
      .select('redemptionHistory.userId')
      .lean();
    excluded.push(...(coupon?.redemptionHistory || []).map((row) => row.userId).filter(Boolean));
  }
  if (excluded.length) and.push({ _id: { $nin: excluded } });
  if (targeting.excludeInactiveDays) {
    and.push({ lastActiveAt: { $gte: daysAgo(Number(targeting.excludeInactiveDays)) } });
  }

  return { $and: and };
};

export const campaignAudience = async (targeting) =>
  User.find(await targetingFilter(targeting)).select(`${PEOPLE_FIELDS} city`).lean();

const inBatches = async (people, task) => {
  const results = [];
  for (let i = 0; i < people.length; i += BATCH) {
    results.push(...(await Promise.all(people.slice(i, i + BATCH).map(task))));
  }
  return results;
};

/**
 * One person's copy: in the app's list, and on the phone if one is registered.
 *
 * A delivery partner's list already reads the admin's own record, so theirs is
 * only pushed; saving a second copy would show the message twice.
 */
const deliver = async (person, { title, message, data }, { inRiderList = true } = {}) => {
  const body = { title, body: message, data, type: 'general' };
  if (person.role === 'rider' && inRiderList) {
    return pushNotificationService.sendToUser(
      person._id,
      { title, body: message },
      data,
      { channelId: 'orders' }
    );
  }
  const result = await notificationService.sendNotificationToUser(
    person._id,
    body,
    person.role === 'vendor' ? 'vendor' : person.role === 'rider' ? 'rider' : 'user'
  );
  return result.pushed;
};

/**
 * Sends a stored notification. The status is claimed first, in one step, so
 * two clicks or two servers cannot send the same message twice.
 */
export const sendStoredNotification = async (id, from = ['draft', 'scheduled']) => {
  const notification = await Notification.findOneAndUpdate(
    { _id: id, isSent: { $ne: true }, status: { $in: [...from, null] } },
    { $set: { status: 'sending' } },
    { new: true }
  );
  if (!notification) return null;

  try {
    const people = await peopleFor(notification.recipient);
    const data = { type: 'general', broadcastId: String(notification._id) };
    const pushed = await inBatches(people, (person) =>
      deliver(person, { title: notification.title, message: notification.message, data }).catch(() => false)
    );
    notification.targetCount = people.length;
    notification.sentCount = pushed.filter(Boolean).length;
    notification.isSent = true;
    notification.sentAt = new Date();
    notification.status = 'sent';
  } catch (error) {
    console.error('[Broadcast] notification', String(id), error?.message || error);
    notification.status = 'failed';
  }
  await notification.save();
  return notification;
};

/** Sends one person a message and keeps the admin's record of it. */
export const sendToPerson = async (person, { title, message, name, createdBy }) => {
  const notification = await Notification.create({
    title,
    message,
    type: 'SYSTEM',
    recipient: 'SPECIFIC',
    recipientUser: person._id,
    recipientName: name || person.name,
    status: 'sending',
    createdBy,
  });
  const data = { type: 'general', broadcastId: String(notification._id) };
  try {
    const pushed = await deliver(person, { title, message, data }, { inRiderList: false });
    Object.assign(notification, {
      status: 'sent', isSent: true, sentAt: new Date(), targetCount: 1, sentCount: pushed ? 1 : 0,
    });
  } catch (error) {
    notification.status = 'failed';
    await notification.save();
    throw error;
  }
  return notification.save();
};

const escapeHtml = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]
  );

const emailBody = (content, name) => `
<div style="font-family:Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#1f2937">
  <h2 style="margin:0 0 12px">${escapeHtml(content.title)}</h2>
  <p style="margin:0 0 8px">Hi ${escapeHtml(name || 'there')},</p>
  <p style="margin:0 0 16px;line-height:1.5;white-space:pre-line">${escapeHtml(content.message)}</p>
  <p style="margin:24px 0 0;font-size:12px;color:#6b7280">Reditoe</p>
</div>`;

const PUSHES = ['PUSH_NOTIFICATION', 'MULTI_CHANNEL'];
const EMAILS = ['EMAIL', 'MULTI_CHANNEL'];

/** Which campaigns can be sent at all. A banner is scheduled on its own page. */
export const isSendable = (campaign) =>
  [...PUSHES, ...EMAILS].includes(campaign?.campaignType) &&
  Boolean(campaign?.content?.title && campaign?.content?.message);

/**
 * Sends a campaign that has been claimed (status ACTIVE) and records what
 * happened to each person, stopping between batches if it is paused.
 */
export const deliverCampaign = async (campaignId) => {
  const campaign = await Campaign.findById(campaignId);
  if (!campaign || campaign.status !== 'ACTIVE') return campaign;

  const done = new Set(campaign.deliveryLogs.map((log) => String(log.userId)));
  const everyone = await campaignAudience(campaign.targeting?.toObject?.() ?? campaign.targeting);
  const people = everyone.filter((person) => !done.has(String(person._id)));
  await Campaign.updateOne({ _id: campaign._id }, { $set: { 'metrics.targetCount': done.size + people.length } });

  const { title, message } = campaign.content;
  const data = { type: 'general', campaignId: String(campaign._id) };

  for (let i = 0; i < people.length; i += BATCH) {
    const still = await Campaign.exists({ _id: campaign._id, status: 'ACTIVE' });
    if (!still) return Campaign.findById(campaign._id);

    const logs = await Promise.all(
      people.slice(i, i + BATCH).map(async (person) => {
        const at = new Date();
        const pushed = PUSHES.includes(campaign.campaignType)
          ? await deliver(person, { title, message, data }, { inRiderList: false }).catch(() => false)
          : false;
        const mailed =
          EMAILS.includes(campaign.campaignType) && person.email
            ? await sendEmail(person.email, title, emailBody(campaign.content, person.name))
            : false;
        const sent = pushed || mailed;
        return {
          userId: person._id,
          status: sent ? 'SENT' : 'FAILED',
          ...(sent
            ? { sentAt: at }
            : { errorMessage: campaign.campaignType === 'EMAIL' ? 'No email could be sent' : 'No phone registered for notifications' }),
        };
      })
    );
    const sent = logs.filter((log) => log.status === 'SENT').length;
    await Campaign.updateOne(
      { _id: campaign._id },
      {
        $push: { deliveryLogs: { $each: logs } },
        $inc: { 'metrics.sentCount': sent, 'metrics.failedCount': logs.length - sent },
      }
    );
  }

  await Campaign.updateOne(
    { _id: campaign._id, status: 'ACTIVE' },
    { $set: { status: 'COMPLETED', completedAt: new Date() } }
  );
  return Campaign.findById(campaign._id);
};

/** Moves a campaign to ACTIVE, once, and leaves the sending running behind. */
export const startCampaign = async (campaignId, { from = ['DRAFT', 'SCHEDULED'], by = null } = {}) => {
  const campaign = await Campaign.findOneAndUpdate(
    { _id: campaignId, status: { $in: from } },
    { $set: { status: 'ACTIVE', activatedAt: new Date(), ...(by ? { activatedBy: by } : {}) } },
    { new: true }
  );
  if (!campaign) return null;
  const sending = deliverCampaign(campaign._id).catch((error) =>
    console.error('[Broadcast] campaign', String(campaign._id), error?.message || error)
  );
  return { campaign, sending };
};

/** Everything whose time has come. Called every half minute by the timer. */
export const sendDueBroadcasts = async (now = new Date()) => {
  const window = { $lte: now, $gte: new Date(now.getTime() - LATEST_MS) };

  const notifications = await Notification.find({ status: 'scheduled', isSent: { $ne: true }, scheduledFor: window })
    .select('_id')
    .lean();
  for (const { _id } of notifications) await sendStoredNotification(_id, ['scheduled']);

  const campaigns = (await Campaign.find({ status: 'SCHEDULED', 'schedule.scheduledAt': window })
    .select('campaignType content')
    .lean()).filter(isSendable);
  for (const { _id } of campaigns) await (await startCampaign(_id, { from: ['SCHEDULED'] }))?.sending;

  return { notifications: notifications.length, campaigns: campaigns.length };
};

export const startBroadcastTimer = (everyMs = 30_000) => {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy || mongoose.connection.readyState !== 1) return;
    busy = true;
    try {
      await sendDueBroadcasts();
    } catch (error) {
      console.error('[BroadcastTimer]', error?.message || error);
    } finally {
      busy = false;
    }
  }, everyMs);
  timer.unref?.();
  return timer;
};
