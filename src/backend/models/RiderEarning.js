/**
 * What a rider earned: one row per delivered order, one per claimed incentive
 * and one per referral reward. An incentive row has `incentiveProgressId`, a
 * referral row has `referralType`, and neither has an order.
 */
import mongoose from 'mongoose';

function paysAnOrder() {
  return !this.incentiveProgressId && !this.referralType;
}

const riderEarningSchema = new mongoose.Schema({
  riderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
  },
  orderId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Order',
    required: paysAnOrder,
  },
  restaurantId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Restaurant',
    required: paysAnOrder,
  },
  /** The finished incentive this row pays for. */
  incentiveProgressId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'RiderIncentiveProgress',
  },
  /** What this row rewards, when it is a referral. */
  referralType: {
    type: String,
    enum: ['rider_signup', 'vendor_signup', 'rider_first_order', 'vendor_first_order'],
  },
  // Earnings breakdown
  deliveryFee: {
    type: Number,
    required: true,
    min: 0,
  },
  commission: {
    type: Number,
    default: 0,
    min: 0,
  },
  incentive: {
    type: Number,
    default: 0,
    min: 0,
  },
  penalty: {
    type: Number,
    default: 0,
    min: 0,
  },
  totalEarning: {
    type: Number,
    required: true,
    min: 0,
  },
  // Distance and time metrics
  distance: {
    type: Number, // in km
    default: 0,
    min: 0,
  },
  deliveryTime: {
    type: Number, // in minutes
    default: 0,
    min: 0,
  },
  // Status
  status: {
    type: String,
    enum: ['earned', 'adjusted', 'reversed'],
    default: 'earned',
  },
  // Adjustment details
  adjustmentInfo: {
    adjustedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
    },
    adjustmentType: {
      type: String,
      enum: ['incentive', 'penalty', 'correction'],
    },
    originalAmount: {
      type: Number,
    },
    adjustmentAmount: {
      type: Number,
    },
    reason: {
      type: String,
      trim: true,
    },
    adjustedAt: {
      type: Date,
    },
  },
  // Incentive tracking
  relatedIncentives: [{
    templateId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'IncentiveTemplate'
    },
    progressContribution: {
      type: Number,
      default: 0
    },
    timestamp: {
      type: Date,
      default: Date.now()
    }
  }],
  // Multi-tenant organization support
  organizationId: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Organization',
    default: null,
  },
}, {
  timestamps: true,
});

// Indexes for performance
riderEarningSchema.index({ createdAt: -1 });
riderEarningSchema.index({ orderId: 1 });
riderEarningSchema.index({ status: 1 });
riderEarningSchema.index({ organizationId: 1 });

/**
 * An order is earned once per rider. Only rows that have an order: without the
 * filter every incentive counts as the same missing order, and a rider could
 * hold one. Named, so it can be built beside the unfiltered
 * `riderId_1_orderId_1` it replaces; that one has to be dropped by hand.
 */
riderEarningSchema.index(
  { riderId: 1, orderId: 1 },
  {
    name: 'riderId_1_orderId_1_has_order',
    unique: true,
    partialFilterExpression: { orderId: { $type: 'objectId' } },
  }
);

// An incentive is paid once.
riderEarningSchema.index(
  { incentiveProgressId: 1 },
  { unique: true, partialFilterExpression: { incentiveProgressId: { $type: 'objectId' } } }
);

const RiderEarning = mongoose.model('RiderEarning', riderEarningSchema);

export default RiderEarning;
