/**
 * Notification model for admin-created notifications.
 * New collection only - does not modify existing schemas.
 * Used by GET/POST/PATCH/DELETE /api/admin/notifications.
 */
import mongoose from 'mongoose';

const notificationSchema = new mongoose.Schema({
  title: {
    type: String,
    required: [true, 'Please provide a title'],
    trim: true,
  },
  message: {
    type: String,
    required: [true, 'Please provide a message'],
    trim: true,
  },
  type: {
    type: String,
    required: true,
    enum: ['ORDER_STATUS', 'PROMOTIONAL', 'SYSTEM', 'ALERT'],
  },
  recipient: {
    type: String,
    required: true,
    // ADMIN is an alert for the console itself; it is never sent to a phone.
    enum: ['ALL', 'CUSTOMERS', 'NEW_CUSTOMERS', 'EXISTING_CUSTOMERS', 'VENDORS', 'RIDERS', 'SPECIFIC', 'ADMIN'],
  },
  /** Who a SPECIFIC message was for. */
  recipientUser: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
  },
  recipientName: {
    type: String,
  },
  isSent: {
    type: Boolean,
    default: false,
  },
  sentAt: {
    type: Date,
    default: null,
  },
  /**
   * Where a message to people stands. Absent on alerts and on records older
   * than the field, which `isSent` alone describes.
   */
  status: {
    type: String,
    enum: ['draft', 'scheduled', 'sending', 'sent', 'failed'],
  },
  /** When a scheduled message should go out. */
  scheduledFor: {
    type: Date,
  },
  /** How many people it was for, and how many phones took it. */
  targetCount: {
    type: Number,
  },
  sentCount: {
    type: Number,
  },
  /** The order an ADMIN alert is about. */
  orderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Order',
    default: null,
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    default: null,
  },
}, {
  timestamps: true,
});

notificationSchema.index({ status: 1, scheduledFor: 1 });

const Notification = mongoose.model('Notification', notificationSchema);

export default Notification;
