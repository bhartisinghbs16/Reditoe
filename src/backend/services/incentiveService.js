/**
 * Incentive Service
 * Handles all incentive-related business logic including progress tracking, completion detection, and reward distribution
 */

import mongoose from 'mongoose';
import IncentiveTemplate from '../models/IncentiveTemplate.js';
import RiderIncentiveProgress from '../models/RiderIncentiveProgress.js';
import RiderEarning from '../models/RiderEarning.js';
import User from '../models/User.js';
import RiderWallet from '../models/RiderWallet.js';
import pushNotificationService from './pushNotificationService.js';
import { incentiveWindow, matchesConditions, onlineHoursIn } from '../utils/incentiveRules.js';

class IncentiveService {
  /**
   * The incentives a rider is working on now, with their progress brought up
   * to date. `progress`, `target`, `reward` and `title` are the names the
   * rider app reads.
   */
  static async getActiveIncentives(riderId) {
    const running = await this.syncIncentives(riderId);
    return running.map(({ template, progress }) => ({
      id: progress._id,
      title: template.name,
      description: template.description,
      type: template.type,
      progress: progress.currentProgress,
      target: progress.targetProgress,
      reward: progress.rewardAmount,
      percentage: progress.progressPercentage,
      status: progress.status,
      expiresAt: progress.expiresAt,
    }));
  }

  /**
   * Brings every incentive offered to the rider up to date and pays the ones
   * that are finished. The app has no claim button, so finishing one is what
   * pays it. Safe to repeat: progress only rises and a payment happens once.
   *
   * Returns what is still running. A finished one whose payment failed is
   * among them, and is tried again next time.
   */
  static async syncIncentives(riderId) {
    const rider = await User.findById(riderId).select('currentRating onlineHistory').lean();
    if (!rider) throw new Error('Rider not found');

    const now = new Date();
    await this.payOwed(riderId, now);
    const running = [];
    for (const template of await IncentiveTemplate.getTemplatesForRider(riderId)) {
      try {
        const minRating = template.conditions?.minRating || 1;
        if (minRating > 1 && (rider.currentRating || 0) < minRating) continue;
        const window = incentiveWindow(template, now);
        if (!window) continue;

        let left = await this.measure(rider, template, window, now);
        // Each further claim in the same period needs the whole target again.
        for (let round = 1; round <= (template.maxClaims || 1); round += 1) {
          let progress = await this.ensureProgress(riderId, template, window, round);
          if (!progress.claimed) {
            progress = await this.raiseProgress(progress, left);
            if (progress.status === 'completed') {
              try {
                const paid = await this.awardIncentive(riderId, progress._id);
                if (paid) {
                  await this.sendIncentiveNotification(riderId, paid, template.name);
                  progress = paid;
                } else {
                  // Paid by another request in the meantime.
                  progress = await RiderIncentiveProgress.findById(progress._id);
                }
              } catch {
                // Logged by awardIncentive; still owed, so it stays on the list.
              }
            }
          }
          if (!progress.claimed) {
            running.push({ template, progress });
            break;
          }
          left -= progress.targetProgress;
        }
      } catch (error) {
        // One bad template must not hide or hold up the others.
        console.error(`[incentive] ${template._id} failed:`, error?.message || error);
      }
    }
    return running;
  }

  /** Finished in time but not paid before the period ended, because paying failed. */
  static async payOwed(riderId, now) {
    const owed = await RiderIncentiveProgress.find({
      riderId, status: 'completed', claimed: { $ne: true }, periodStart: { $type: 'date' }, expiresAt: { $lte: now },
    }).populate('templateId', 'name');
    for (const { _id, templateId } of owed) {
      try {
        const paid = await this.awardIncentive(riderId, _id);
        if (paid) await this.sendIncentiveNotification(riderId, paid, templateId?.name);
      } catch {
        // Logged by awardIncentive; tried again next time.
      }
    }
  }

  /**
   * How far the rider has come in this period.
   *
   * Deliveries are read from the earning rows: there is one per delivered
   * order, dated when it was delivered, so none is counted twice.
   */
  static async measure(rider, template, window, now = new Date()) {
    if (template.type === 'time_based') return onlineHoursIn(rider.onlineHistory, window, now);
    // Being well rated has no moment at which it is finished, so nothing is
    // paid for it until somebody decides one.
    if (template.type === 'rating_target') return 0;

    const rows = await RiderEarning.find({
      riderId: rider._id,
      orderId: { $type: 'objectId' },
      status: { $ne: 'reversed' },
      createdAt: { $gte: window.start, $lt: window.end },
    }).populate('orderId', 'total distanceKmUsed deliveryAddress').lean();
    const counted = rows.filter((row) => row.orderId && matchesConditions(template, row.orderId, row.createdAt));
    if (template.type !== 'earnings_target') return counted.length;
    return Math.round(counted.reduce((sum, row) => sum + row.totalEarning, 0) * 100) / 100;
  }

  /** The rider's record for one claim of one period, made if it is not there. */
  static async ensureProgress(riderId, template, window, round = 1) {
    const key = { riderId, templateId: template._id, periodStart: window.period, round };
    const existing = await RiderIncentiveProgress.findOne(key);
    if (existing) return existing;
    try {
      return await RiderIncentiveProgress.create({
        ...key,
        targetProgress: template.targetValue,
        rewardAmount: template.rewardAmount,
        expiresAt: window.end,
        status: 'active',
      });
    } catch (error) {
      // Another request made it first.
      if (error?.code === 11000) return RiderIncentiveProgress.findOne(key);
      throw error;
    }
  }

  /** Moves progress up to `value`, never down, and marks it completed at the target. */
  static async raiseProgress(progress, value) {
    const reached = Math.max(0, Math.min(value, progress.targetProgress));
    if (progress.status !== 'active' || reached <= progress.currentProgress) return progress;
    const now = new Date();
    const done = reached >= progress.targetProgress;
    const updated = await RiderIncentiveProgress.findOneAndUpdate(
      { _id: progress._id, status: 'active', currentProgress: { $lt: reached } },
      {
        $set: {
          currentProgress: reached,
          completionPercentage: Math.round((reached / progress.targetProgress) * 100),
          lastProgressUpdate: now,
          ...(done ? { status: 'completed', completedAt: now } : {}),
        },
        $push: {
          progressHistory: {
            $each: [{
              value: reached,
              timestamp: now,
              trigger: 'auto_calculation',
              metadata: { previousValue: progress.currentProgress, newValue: reached },
            }],
            $slice: -50,
          },
        },
      },
      { new: true }
    );
    return updated || RiderIncentiveProgress.findById(progress._id);
  }

  /** After a delivery is settled and its earning row is written. */
  static async updateProgressOnOrder(riderId) {
    return this.syncIncentives(riderId);
  }

  /**
   * Pays a finished incentive if it can still be claimed
   */
  static async checkIncentiveCompletion(riderId, progressId) {
    try {
      const paid = await this.awardIncentive(riderId, progressId);
      const progress = paid || await RiderIncentiveProgress.findOne({ _id: progressId, riderId });
      if (!progress) {
        throw new Error('Progress record not found');
      }
      await progress.populate('templateId');
      if (paid) await this.sendIncentiveNotification(riderId, progress, progress.templateId?.name);
      return { completed: Boolean(paid), progress };
    } catch (error) {
      console.error('Error checking incentive completion:', error);
      throw error;
    }
  }

  /**
   * Award incentive reward to rider
   *
   * The claim, the wallet credit and the earning row are one transaction, so a
   * failure leaves the incentive unclaimed and it can be tried again. Returns
   * null when there is nothing to pay: not finished in time, already claimed, or
   * another rider's.
   */
  static async awardIncentive(riderId, progressId) {
    try {
      return await mongoose.connection.transaction(async (session) => {
        const now = new Date();
        const progress = await RiderIncentiveProgress.findOneAndUpdate(
          { _id: progressId, riderId, status: 'completed', claimed: { $ne: true }, $expr: { $lte: ['$completedAt', '$expiresAt'] } },
          [{
            $set: {
              status: 'claimed',
              claimed: true,
              claimedAt: now,
              claimedRewardAmount: '$rewardAmount',
              claimsCount: { $add: [{ $ifNull: ['$claimsCount', 0] }, 1] },
              updatedAt: now,
            },
          }],
          { new: true, session }
        );
        if (!progress) return null;

        await this.addRewardToWallet(riderId, progress.rewardAmount, session);
        await this.createIncentiveEarning(riderId, progress, session);
        return progress;
      });
    } catch (error) {
      console.error('Error awarding incentive:', error);
      throw error;
    }
  }

  /**
   * Add reward to rider's wallet
   */
  static async addRewardToWallet(riderId, amount, session) {
    return RiderWallet.findOneAndUpdate(
      { riderId },
      { $inc: { balance: amount, totalEarnings: amount }, $set: { lastEarningDate: new Date() } },
      { new: true, upsert: true, setDefaultsOnInsert: true, session }
    );
  }

  /**
   * Create earning record for incentive
   */
  static async createIncentiveEarning(riderId, progress, session) {
    const template = await IncentiveTemplate.findById(progress.templateId).select('name').session(session).lean();
    const earning = new RiderEarning({
      riderId,
      incentiveProgressId: progress._id,
      deliveryFee: 0,
      incentive: progress.rewardAmount,
      totalEarning: progress.rewardAmount,
      status: 'earned',
      adjustmentInfo: {
        adjustmentType: 'incentive',
        originalAmount: 0,
        adjustmentAmount: progress.rewardAmount,
        reason: template?.name || 'Incentive',
        adjustedAt: progress.claimedAt,
      },
      relatedIncentives: [{
        templateId: progress.templateId,
        progressContribution: progress.targetProgress,
        timestamp: progress.claimedAt,
      }],
    });
    await earning.save({ session });
    return earning;
  }

  /**
   * Gives riders their record for the current period. Without `riderIds`,
   * everybody online, and then only when the template assigns itself.
   */
  static async assignIncentivesToRiders(templateId, riderIds = []) {
    const template = await IncentiveTemplate.findById(templateId);
    if (!template || (!riderIds.length && !template.autoAssign)) return [];

    if (!riderIds.length) {
      riderIds = await User.find({ role: 'rider', isBlocked: false, isOnline: true }).distinct('_id');
    } else if (template.targetRiderIds.length) {
      // An empty list means everybody; one that names riders has to name these.
      template.targetRiderIds.addToSet(...riderIds);
      await template.save();
    }

    const window = incentiveWindow(template);
    if (!window) return [];
    const assignments = [];
    for (const riderId of riderIds) {
      try {
        const progress = await this.ensureProgress(riderId, template, window);
        assignments.push({ riderId, templateId, progressId: progress._id });
      } catch (error) {
        console.error(`Failed to assign incentive to rider ${riderId}:`, error);
      }
    }
    return assignments;
  }

  /** Tells the rider an incentive was paid. Never throws; the money is in either way. */
  static async sendIncentiveNotification(riderId, progress, name) {
    try {
      await pushNotificationService.sendToUser(
        String(riderId),
        {
          title: 'Incentive earned',
          body: `₹${progress.rewardAmount} for "${name || 'your incentive'}" is in your wallet.`,
        },
        { type: 'incentive_paid' }
      );
    } catch (error) {
      console.error('Error sending incentive notification:', error?.message || error);
    }
  }

  /**
   * Get incentive statistics
   */
  static async getIncentiveStats() {
    try {
      const totalTemplates = await IncentiveTemplate.countDocuments({ isActive: true });
      const totalProgress = await RiderIncentiveProgress.countDocuments();
      const completedProgress = await RiderIncentiveProgress.countDocuments({ status: 'completed' });
      const claimedProgress = await RiderIncentiveProgress.countDocuments({ status: 'claimed' });
      const expiredProgress = await RiderIncentiveProgress.countDocuments({ status: 'expired' });

      const totalRewards = await RiderIncentiveProgress.aggregate([
        { $group: { _id: null, totalRewardAmount: { $sum: '$rewardAmount' } } }
      ]);

      return {
        totalTemplates,
        totalProgress,
        completedProgress,
        claimedProgress,
        expiredProgress,
        totalRewards: totalRewards[0]?.totalRewardAmount || 0,
        completionRate: totalProgress > 0 ? (completedProgress / totalProgress) * 100 : 0,
        claimRate: completedProgress > 0 ? (claimedProgress / completedProgress) * 100 : 0
      };
    } catch (error) {
      console.error('Error getting incentive stats:', error);
      throw error;
    }
  }

  /**
   * Cleanup expired progress records
   */
  static async cleanupExpiredRecords() {
    try {
      const result = await RiderIncentiveProgress.cleanupExpired();
      console.log(`Cleaned up ${result.deletedCount} expired incentive records`);
      return result;
    } catch (error) {
      console.error('Error cleaning up expired records:', error);
      throw error;
    }
  }
}

export default IncentiveService;
