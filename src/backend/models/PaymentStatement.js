/**
 * What "Process Payment" issued to one restaurant or delivery partner for one
 * billing period.
 *
 * It keeps which orders it covers rather than a file: the PDFs are drawn from
 * those orders when asked for, and an order already on a statement is never
 * put on a second one. Nothing here moves money.
 */
import mongoose from 'mongoose';

const ref = (model) => ({ type: mongoose.Schema.Types.ObjectId, ref: model, default: null });

const paymentStatementSchema = new mongoose.Schema({
  // The bill number printed on the statement.
  number: { type: String, required: true, unique: true },
  payeeType: { type: String, enum: ['vendor', 'rider'], required: true },
  restaurantId: ref('Restaurant'),
  riderId: ref('User'),
  // Kept so the list can be searched, and still reads right if a partner is renamed.
  payeeName: { type: String, default: '' },
  // India dates, both included.
  from: { type: String, required: true },
  to: { type: String, required: true },
  // Vendor: the delivered and cancelled orders. Partner: the deliveries paid for.
  orderIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Order' }],
  earningIds: [{ type: mongoose.Schema.Types.ObjectId, ref: 'RiderEarning' }],
  // Joining and referral bonuses counted here, by when they were credited.
  bonusTimes: [Date],
  deliveredCount: { type: Number, default: 0 },
  gross: { type: Number, required: true },
  deductions: { type: Number, required: true },
  net: { type: Number, required: true },
  generatedBy: ref('User'),
}, { timestamps: true });

paymentStatementSchema.index({ restaurantId: 1, createdAt: -1 });
paymentStatementSchema.index({ riderId: 1, createdAt: -1 });
paymentStatementSchema.index({ createdAt: -1 });

/*
 * No order, delivery or bonus on two statements, even when two admins press
 * the button at the same moment: the second save is refused by the database.
 */
const once = (fields, list) => paymentStatementSchema.index(fields, {
  unique: true,
  partialFilterExpression: { [`${list}.0`]: { $exists: true } },
});
once({ orderIds: 1 }, 'orderIds');
once({ earningIds: 1 }, 'earningIds');
once({ riderId: 1, bonusTimes: 1 }, 'bonusTimes');

export default mongoose.model('PaymentStatement', paymentStatementSchema);
