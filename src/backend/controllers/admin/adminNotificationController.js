/**
 * Admin notification controller. CRUD for notifications (admin only).
 * Does NOT modify existing controllers or mobile app.
 */
import Notification from '../../models/Notification.js';
import UserNotification from '../../models/UserNotification.js';
import RiderNotificationRead from '../../models/RiderNotificationRead.js';
import Restaurant from '../../models/Restaurant.js';
import User from '../../models/User.js';
import { sendStoredNotification, sendToPerson } from '../../services/broadcastService.js';
import mongoose from 'mongoose';

const TYPES = ['ORDER_STATUS', 'PROMOTIONAL', 'SYSTEM', 'ALERT'];
const RECIPIENTS = ['ALL', 'CUSTOMERS', 'NEW_CUSTOMERS', 'EXISTING_CUSTOMERS', 'VENDORS', 'RIDERS', 'SPECIFIC'];
const STATUSES = ['draft', 'scheduled', 'sending', 'sent', 'failed'];

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Records from before the status field only say whether they were sent. */
const statusOf = (row) => row.status || (row.isSent ? 'sent' : 'draft');

/** How many people opened each message, from the lists their apps keep. */
const readCounts = async (ids) => {
  const [people, riders] = await Promise.all([
    UserNotification.aggregate([
      { $match: { 'data.broadcastId': { $in: ids.map(String) }, read: true } },
      { $group: { _id: '$data.broadcastId', count: { $sum: 1 } } },
    ]),
    RiderNotificationRead.aggregate([
      { $match: { notificationId: { $in: ids } } },
      { $group: { _id: '$notificationId', count: { $sum: 1 } } },
    ]),
  ]);
  const counts = new Map();
  for (const { _id, count } of [...people, ...riders]) {
    counts.set(String(_id), (counts.get(String(_id)) || 0) + count);
  }
  return counts;
};

/** The console reads `audience`, `status` and the two counts. */
const present = (row, reads = new Map()) => {
  const data = typeof row.toObject === 'function' ? row.toObject() : row;
  return {
    ...data,
    audience: String(data.recipient || '').toLowerCase(),
    status: statusOf(data),
    readCount: reads.get(String(data._id)) || 0,
  };
};

/**
 * GET /admin/notifications - List notifications (paginated, filterable)
 */
export const getNotifications = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const skip = (page - 1) * limit;
    const type = req.query.type;
    const recipient = req.query.recipient;
    const isSent = req.query.isSent;
    const search = String(req.query.search || '').trim();
    const status = String(req.query.status || '').toLowerCase();
    const audience = String(req.query.audience || '').toUpperCase();

    const filter = {};
    if (type && TYPES.includes(type)) filter.type = type;
    if (recipient && [...RECIPIENTS, 'ADMIN'].includes(recipient)) filter.recipient = recipient;
    // The campaign list is about messages to people, not the console's own alerts.
    else if (recipient === 'PEOPLE') filter.recipient = { $ne: 'ADMIN' };
    if (isSent !== undefined && isSent !== '') {
      filter.isSent = isSent === 'true';
    }
    if (audience && RECIPIENTS.includes(audience)) filter.recipient = audience;
    const and = [];
    if (search) {
      const match = new RegExp(escapeRegex(search), 'i');
      and.push({ $or: [{ title: match }, { message: match }] });
    }
    if (status === 'sent') and.push({ $or: [{ status: 'sent' }, { status: null, isSent: true }] });
    else if (status === 'draft') and.push({ $or: [{ status: 'draft' }, { status: null, isSent: { $ne: true } }] });
    else if (STATUSES.includes(status)) and.push({ status });
    if (and.length) filter.$and = and;

    const [notifications, total] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Notification.countDocuments(filter),
    ]);
    const reads = recipient === 'ADMIN' ? new Map() : await readCounts(notifications.map((row) => row._id));

    res.status(200).json({
      status: 'success',
      data: { notifications: notifications.map((row) => present(row, reads)) },
      total,
      page,
      totalPages: Math.ceil(total / limit),
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: error.message || 'Failed to fetch notifications',
    });
  }
};

/**
 * GET /admin/notifications/:id - Get one notification
 */
export const getNotificationById = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid notification ID',
      });
    }

    const notification = await Notification.findById(id).lean();
    if (!notification) {
      return res.status(404).json({
        status: 'error',
        message: 'Notification not found',
      });
    }

    res.status(200).json({
      status: 'success',
      data: { notification },
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: error.message || 'Failed to fetch notification',
    });
  }
};

/**
 * POST /admin/notifications - Create draft notification
 */
/**
 * The console describes who a notification goes to as its "audience", and
 * writes both audience and type in prose ("All users", "Promotional"). Mapped
 * onto the stored enums here so the screen can keep its own wording.
 */
const AUDIENCE_ALIASES = {
  'ALL USERS': 'ALL',
  EVERYONE: 'ALL',
  CUSTOMER: 'CUSTOMERS',
  USERS: 'CUSTOMERS',
  VENDOR: 'VENDORS',
  RESTAURANTS: 'VENDORS',
  RIDER: 'RIDERS',
  'DELIVERY PARTNERS': 'RIDERS',
};

function normaliseEnum(value, allowed, aliases = {}) {
  if (value === undefined || value === null) return value;
  const upper = String(value).trim().toUpperCase().replace(/[\s-]+/g, ' ');
  const mapped = aliases[upper] ?? upper.replace(/ /g, '_');
  return allowed.includes(mapped) ? mapped : value;
}

/**
 * Sends, and waits a few seconds for it. A small audience is finished by then
 * and the screen can show real numbers; a large one carries on behind the
 * reply and is listed as "sending".
 */
const deliverOrStart = async (id) => {
  const sending = sendStoredNotification(id).catch((error) =>
    console.error('[AdminNotification] send', String(id), error?.message || error)
  );
  let timer;
  const patience = new Promise((resolve) => {
    timer = setTimeout(resolve, 8000);
  });
  await Promise.race([sending, patience]);
  clearTimeout(timer);
  return Notification.findById(id);
};

export const createNotification = async (req, res) => {
  try {
    const { title, message } = req.body;
    const type = normaliseEnum(req.body.type, TYPES);
    const recipient = normaliseEnum(
      req.body.recipient ?? req.body.audience,
      RECIPIENTS,
      AUDIENCE_ALIASES
    );

    if (!title || !message || !type || !recipient) {
      return res.status(400).json({
        status: 'error',
        message: 'Please provide title, message, type, and recipient',
      });
    }
    if (!TYPES.includes(type)) {
      return res.status(400).json({
        status: 'error',
        message: `Invalid type. Must be one of: ${TYPES.join(', ')}`,
      });
    }
    if (!RECIPIENTS.includes(recipient)) {
      return res.status(400).json({
        status: 'error',
        message: `Invalid recipient. Must be one of: ${RECIPIENTS.join(', ')}`,
      });
    }

    const status = String(req.body.status || 'draft').toLowerCase();
    if (!['draft', 'scheduled', 'sent'].includes(status)) {
      return res.status(400).json({ status: 'error', message: 'Choose to send now, schedule, or save as a draft' });
    }
    const scheduledFor = status === 'scheduled' ? new Date(req.body.scheduledFor ?? req.body.sentAt) : null;
    if (scheduledFor && !(scheduledFor.getTime() > Date.now())) {
      return res.status(400).json({ status: 'error', message: 'Pick a time in the future to send this' });
    }

    let notification = await Notification.create({
      title: title.trim(),
      message: message.trim(),
      type,
      recipient,
      // "Send now" starts as a draft and is sent just below, so one that fails
      // half way is still on the list to be looked at.
      status: status === 'scheduled' ? 'scheduled' : 'draft',
      ...(scheduledFor ? { scheduledFor } : {}),
      isSent: false,
      sentAt: null,
      createdBy: req.user?.id || req.user?._id || null,
    });
    if (status === 'sent') notification = await deliverOrStart(notification._id);

    res.status(201).json({
      status: 'success',
      data: { notification: present(notification) },
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: error.message || 'Failed to create notification',
    });
  }
};

/**
 * POST /admin/notifications/person - Message one customer, partner or restaurant.
 */
export const messagePerson = async (req, res) => {
  const refuse = (status, message) => res.status(status).json({ status: 'error', message });
  try {
    const { userId, restaurantId } = req.body;
    const title = String(req.body.title || '').trim();
    const message = String(req.body.message || '').trim();
    if (!title || !message) return refuse(400, 'Write a title and a message');
    if (!mongoose.isValidObjectId(restaurantId || userId)) return refuse(400, 'Choose who to message');

    const shop = restaurantId ? await Restaurant.findById(restaurantId).select('name owner').lean() : null;
    if (restaurantId && !shop?.owner) return refuse(404, 'This restaurant has no owner account to message');
    const person = await User.findById(shop ? shop.owner : userId).select('_id name email role').lean();
    if (!person) return refuse(404, 'That account no longer exists');

    const notification = await sendToPerson(person, {
      title,
      message,
      name: shop?.name,
      createdBy: req.user?.id || req.user?._id || null,
    });
    res.status(201).json({ status: 'success', data: { notification: present(notification) } });
  } catch (error) {
    refuse(500, error.message || 'Could not send the message');
  }
};

/**
 * PATCH /admin/notifications/:id/send - Send a draft or scheduled one now (idempotent)
 */
export const sendNotification = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid notification ID',
      });
    }

    let notification = await Notification.findById(id);
    if (!notification) {
      return res.status(404).json({
        status: 'error',
        message: 'Notification not found',
      });
    }

    if (!notification.isSent) {
      notification = await deliverOrStart(notification._id);
    }

    res.status(200).json({
      status: 'success',
      data: { notification: present(notification) },
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: error.message || 'Failed to send notification',
    });
  }
};

/**
 * DELETE /admin/notifications/:id - Delete notification
 */
export const deleteNotification = async (req, res) => {
  try {
    const { id } = req.params;
    if (!id || !mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid notification ID',
      });
    }

    const notification = await Notification.findByIdAndDelete(id);
    if (!notification) {
      return res.status(404).json({
        status: 'error',
        message: 'Notification not found',
      });
    }

    res.status(200).json({
      status: 'success',
      message: 'Notification deleted',
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: error.message || 'Failed to delete notification',
    });
  }
};
