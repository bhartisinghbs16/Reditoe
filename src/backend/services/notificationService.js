import Restaurant from '../models/Restaurant.js';
import UserNotification from '../models/UserNotification.js';
import Order from '../models/Order.js';
import pushNotificationService from './pushNotificationService.js';

/** The Android channel each app creates. An unknown one would arrive silently. */
const CHANNELS = { user: 'order-updates', vendor: 'orders', rider: 'orders', DeliveryBoy: 'orders' };

/**
 * Saves a notification for the in-app list and sends it to the phone.
 *
 * The sending itself belongs to pushNotificationService. This class used to
 * have its own Firebase client that was never created, so every push it tried
 * failed.
 */
class NotificationService {
  /**
   * The account whose phones to ring. A vendor may be named by restaurant, but
   * the vendor app registers its phone on the owner's account.
   */
  async accountFor(userId, userType = 'user') {
    if (userType !== 'vendor') return String(userId);
    const restaurant = await Restaurant.findById(userId).select('owner').lean();
    return String(restaurant?.owner || userId);
  }

  async registerDeviceToken(userId, token, userType = 'user') {
    await pushNotificationService.storeDeviceToken(await this.accountFor(userId, userType), token);
    return { success: true };
  }

  async unregisterDeviceToken(userId, token, userType = 'user') {
    await pushNotificationService.removeDeviceToken(await this.accountFor(userId, userType), token);
    return { success: true };
  }

  /** Saved first, so it is in the list even when no phone can be reached. */
  async sendNotificationToUser(userId, notification, userType = 'user') {
    const account = await this.accountFor(userId, userType);
    await this.storeNotification(account, notification, userType);
    const pushed = await pushNotificationService.sendToUser(
      account,
      { title: notification.title, body: notification.body, imageUrl: notification.imageUrl },
      notification.data || {},
      { channelId: CHANNELS[userType] || CHANNELS.user }
    );
    return { success: true, pushed };
  }

  async sendNotificationToMultipleUsers(userIds, notification, userType = 'user') {
    const results = await Promise.allSettled(
      userIds.map((userId) => this.sendNotificationToUser(userId, notification, userType))
    );
    const successCount = results.filter((r) => r.status === 'fulfilled' && r.value.pushed).length;
    return { success: true, successCount, failureCount: userIds.length - successCount };
  }

  /**
   * Tells the customer, and the restaurant where it concerns them, that an
   * order has moved. One message per real event: the steps inside the kitchen
   * are on the tracking screen and do not ring anybody.
   *
   * `by` is who did it; they are not told about their own action. The delivery
   * partner's alerts are sent by riderPushService. Never throws, so callers
   * can leave it running behind the response.
   */
  async announceOrderStatus(orderId, event, { by = null } = {}) {
    try {
      const order = await this.getOrderDetails(orderId);
      if (!order) return;

      const to = [];
      if (event !== 'order_placed' && by !== 'customer') to.push(['customer', 'user', order.userId]);
      if (['order_placed', 'order_cancelled'].includes(event) && by !== 'vendor') {
        to.push(['vendor', 'vendor', order.vendorId]);
      }
      await Promise.allSettled(
        to
          .filter(([, , id]) => id)
          .map(([recipient, userType, id]) =>
            this.sendNotificationToUser(
              id,
              this.createOrderNotification(order, event, recipient, { by }),
              userType
            )
          )
      );
    } catch (error) {
      console.error('[OrderStatusNotification]', error?.message || error);
    }
  }

  async sendOrderNotification(orderId, notificationType, additionalData = {}) {
    try {
      const order = await this.getOrderDetails(orderId);
      if (!order) {
        throw new Error('Order not found');
      }

      const notifications = [];

      // Customer notification
      if (notificationType !== 'order_placed') {
        notifications.push({
          userId: order.userId,
          userType: 'user',
          notification: this.createOrderNotification(order, notificationType, 'customer', additionalData),
        });
      }

      // Restaurant notification
      if (['order_placed', 'order_cancelled'].includes(notificationType)) {
        notifications.push({
          userId: order.vendorId,
          userType: 'vendor',
          notification: this.createOrderNotification(order, notificationType, 'vendor', additionalData),
        });
      }

      // Send all notifications
      const results = await Promise.allSettled(
        notifications.map(({ userId, userType, notification }) =>
          this.sendNotificationToUser(userId, notification, userType)
        )
      );

      return results.map(result =>
        result.status === 'fulfilled' ? result.value : { success: false, error: result.reason }
      );
    } catch (error) {
      console.error('Error sending order notification:', error);
      throw error;
    }
  }

  createOrderNotification(order, notificationType, recipient, additionalData) {
    const notifications = {
      order_placed: {
        customer: {
          title: 'Order Placed Successfully!',
          body: `Your order #${order.orderNumber} has been placed and is being processed.`,
          type: 'order',
          data: { orderId: order._id.toString(), orderNumber: order.orderNumber, type: 'order_placed' },
        },
        vendor: {
          title: 'New Order Received!',
          body: `New order #${order.orderNumber} received. Please accept to start preparing.`,
          type: 'order',
          data: { orderId: order._id.toString(), orderNumber: order.orderNumber, type: 'new_order' },
        },
      },
      order_accepted: {
        customer: {
          title: 'Order Accepted!',
          body: `Your order #${order.orderNumber} has been accepted by the restaurant.`,
          type: 'order',
          data: { orderId: order._id.toString(), orderNumber: order.orderNumber, type: 'order_accepted' },
        },
        rider: {
          title: 'New Order Assignment!',
          body: `You have been assigned order #${order.orderNumber}. Please pick it up from the restaurant.`,
          type: 'order',
          data: { orderId: order._id.toString(), orderNumber: order.orderNumber, type: 'new_assignment' },
        },
      },
      order_picked: {
        customer: {
          title: 'Order Picked Up!',
          body: `Your order #${order.orderNumber} has been picked up from the restaurant.`,
          type: 'delivery',
          data: { orderId: order._id.toString(), orderNumber: order.orderNumber, type: 'order_picked' },
        },
      },
      order_on_the_way: {
        customer: {
          title: 'Order On The Way!',
          body: `Your order #${order.orderNumber} is on the way.${additionalData.eta ? ` Estimated arrival: ${additionalData.eta}` : ''}`,
          type: 'delivery',
          data: { orderId: order._id.toString(), orderNumber: order.orderNumber, type: 'on_the_way' },
        },
      },
      order_delivered: {
        customer: {
          title: 'Order Delivered!',
          body: `Your order #${order.orderNumber} has been delivered successfully. Enjoy your meal!`,
          type: 'delivery',
          data: { orderId: order._id.toString(), orderNumber: order.orderNumber, type: 'order_delivered' },
        },
      },
      order_cancelled: {
        customer: {
          title: 'Order Cancelled',
          body: `Your order #${order.orderNumber} has been cancelled. Refund will be processed if applicable.`,
          type: 'order',
          data: { orderId: order._id.toString(), orderNumber: order.orderNumber, type: 'order_cancelled' },
        },
        vendor: {
          title: 'Order Cancelled',
          body: `Order #${order.orderNumber} has been cancelled by ${additionalData.by === 'admin' ? 'Reditoe' : 'the customer'}.`,
          type: 'order',
          data: { orderId: order._id.toString(), orderNumber: order.orderNumber, type: 'order_cancelled' },
        },
      },
    };

    return notifications[notificationType]?.[recipient] || {
      title: 'Order Update',
      body: `Your order #${order.orderNumber} has been updated.`,
      type: 'order',
      data: { orderId: order._id.toString(), orderNumber: order.orderNumber },
    };
  }

  async sendPaymentNotification(userId, paymentType, paymentData) {
    try {
      const notifications = {
        payment_success: {
          title: 'Payment Successful!',
          body: `Your payment of ₹${paymentData.amount} has been processed successfully.`,
          type: 'payment',
          data: { 
            type: 'payment_success',
            paymentId: paymentData.paymentId,
            amount: paymentData.amount.toString(),
            orderId: paymentData.orderId,
          },
        },
        payment_failed: {
          title: 'Payment Failed',
          body: `Your payment of ₹${paymentData.amount} could not be processed. Please try again.`,
          type: 'payment',
          data: { 
            type: 'payment_failed',
            paymentId: paymentData.paymentId,
            amount: paymentData.amount.toString(),
            orderId: paymentData.orderId,
          },
        },
        wallet_topup: {
          title: 'Wallet Top-up Successful!',
          body: `Your wallet has been credited with ₹${paymentData.amount}.`,
          type: 'payment',
          data: { 
            type: 'wallet_topup',
            amount: paymentData.amount.toString(),
            transactionId: paymentData.transactionId,
          },
        },
        withdrawal_approved: {
          title: 'Withdrawal Approved!',
          body: `Your withdrawal request of ₹${paymentData.amount} has been approved and processed.`,
          type: 'payment',
          data: { 
            type: 'withdrawal_approved',
            amount: paymentData.amount.toString(),
            withdrawalId: paymentData.withdrawalId,
          },
        },
      };

      const notification = notifications[paymentType];
      if (!notification) {
        throw new Error(`Unknown payment notification type: ${paymentType}`);
      }

      return await this.sendNotificationToUser(userId, notification);
    } catch (error) {
      console.error('Error sending payment notification:', error);
      throw error;
    }
  }

  async storeNotification(userId, notification, userType = 'user') {
    try {
      const normalizedUserType =
        userType === 'rider' || userType === 'DeliveryBoy'
          ? 'DeliveryBoy'
          : userType === 'vendor'
            ? 'Vendor'
            : 'User';

      console.log('[storeNotification] Saving notification:', {
        userId: userId?.toString(),
        userType: normalizedUserType,
        title: notification.title,
        type: notification.type || 'general',
      });

      const notificationDoc = new UserNotification({
        userId,
        userType: normalizedUserType,
        title: notification.title,
        body: notification.body,
        data: notification.data || {},
        type: notification.type || 'general',
        read: false,
      });

      const saved = await notificationDoc.save();
      console.log('[storeNotification] Saved successfully:', saved._id.toString());
      return saved;
    } catch (error) {
      console.error('[storeNotification] FAILED:', error.message);
      console.error('[storeNotification] Full error:', JSON.stringify(error, null, 2));
    }
  }

  async getUserNotifications(userId, userType = 'user', page = 1, limit = 20) {
    try {
      const skip = (page - 1) * limit;
      
      const normalizedUserType =
        userType === 'rider' || userType === 'DeliveryBoy'
          ? 'DeliveryBoy'
          : userType === 'vendor'
            ? 'Vendor'
            : 'User';

      const notifications = await UserNotification.find({ userId, userType: normalizedUserType })
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean();

      const total = await UserNotification.countDocuments({ userId, userType: normalizedUserType });

      return {
        notifications,
        pagination: {
          page,
          limit,
          total,
          pages: Math.ceil(total / limit),
        },
      };
    } catch (error) {
      console.error('Error getting user notifications:', error);
      throw error;
    }
  }

  async markNotificationAsRead(notificationId, userId) {
    try {
      await UserNotification.findOneAndUpdate(
        { _id: notificationId, userId },
        { read: true, readAt: new Date() },
        { new: true }
      );

      return { success: true };
    } catch (error) {
      console.error('Error marking notification as read:', error);
      throw error;
    }
  }

  async markAllNotificationsAsRead(userId, userType = 'user') {
    try {
      const normalizedUserType =
        userType === 'rider' || userType === 'DeliveryBoy'
          ? 'DeliveryBoy'
          : userType === 'vendor'
            ? 'Vendor'
            : 'User';

      await UserNotification.updateMany(
        { userId, userType: normalizedUserType, read: false },
        { read: true, readAt: new Date() }
      );

      return { success: true };
    } catch (error) {
      console.error('Error marking all notifications as read:', error);
      throw error;
    }
  }

  async deleteNotification(notificationId, userId) {
    try {
      await UserNotification.findOneAndDelete({ _id: notificationId, userId });
      return { success: true };
    } catch (error) {
      console.error('Error deleting notification:', error);
      throw error;
    }
  }

  async clearAllNotifications(userId, userType = 'user') {
    try {
      const normalizedUserType =
        userType === 'rider' || userType === 'DeliveryBoy'
          ? 'DeliveryBoy'
          : userType === 'vendor'
            ? 'Vendor'
            : 'User';

      await UserNotification.deleteMany({ userId, userType: normalizedUserType });
      return { success: true };
    } catch (error) {
      console.error('Error clearing all notifications:', error);
      throw error;
    }
  }

  async getOrderDetails(orderId) {
    try {
      const order = await Order.findById(orderId).lean();
      if (!order) return null;
      return {
        ...order,
        vendorId: order.restaurantId,
        assignedRider: order.riderId
      };
    } catch (error) {
      console.error('Error getting order details:', error);
      throw error;
    }
  }
}

export default new NotificationService();
