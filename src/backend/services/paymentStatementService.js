/**
 * Invoices and payment statements for restaurants and delivery partners.
 *
 * Reads the orders of a billing period and turns them into documents:
 *   vendor   earnings & payout statement, Reditoe's tax invoice for its fees,
 *            and the restaurant's own tax invoice for every delivered order
 *   rider    earnings & payout statement
 *
 * `processPayment` issues them for everybody who has something to be paid
 * for. It records what was issued and moves no money.
 */
import mongoose from 'mongoose';
import DeliveryBoy from '../models/DeliveryBoy.js';
import Invoice from '../models/Invoice.js';
import Order from '../models/Order.js';
import PaymentLog from '../models/PaymentLog.js';
import PaymentStatement from '../models/PaymentStatement.js';
import Refund from '../models/Refund.js';
import Restaurant from '../models/Restaurant.js';
import RiderBankAccount from '../models/RiderBankAccount.js';
import RiderEarning from '../models/RiderEarning.js';
import RiderWallet from '../models/RiderWallet.js';
import RiderWithdrawal from '../models/RiderWithdrawal.js';
import Settings from '../models/Settings.js';
import User from '../models/User.js';
import VendorKYC from '../models/VendorKYC.js';
import { buildInvoiceData, deliveredAt, renderRestaurantInvoices } from '../utils/billing/customerInvoice.js';
import { buildStatementData, renderRiderStatement } from '../utils/billing/riderStatement.js';
import {
  buildVendorStatementData, renderVendorFeeInvoice, renderVendorStatement,
} from '../utils/billing/vendorStatement.js';
import { round2 } from '../utils/billing/pdfBase.js';
import pushNotificationService from './pushNotificationService.js';

const MAX_ORDERS = 5000;
const MAX_PERIOD_DAYS = 93;
/** One invoice is one page; more than this in a file is slow to open on a phone. */
const INVOICES_PER_FILE = 200;
const DAY_MS = 24 * 60 * 60 * 1000;

const istDay = (date = new Date()) =>
  new Date(date).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

const isDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))
  && !Number.isNaN(Date.parse(`${value}T00:00:00+05:30`));

export const isId = (value) => mongoose.Types.ObjectId.isValid(String(value || ''));

const escaped = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const daysOf = (from, to) => ({
  from,
  to,
  start: new Date(`${from}T00:00:00+05:30`),
  end: new Date(`${to}T23:59:59.999+05:30`),
});

/** A billing period in India dates, both days included, or why it cannot be used. */
export function billingPeriod(from, to, now = new Date()) {
  if (!isDay(from) || !isDay(to)) return { error: 'Choose the first and last day of the billing period.' };
  const period = daysOf(from, to);
  if (period.start > period.end) return { error: 'The first day must not be after the last day.' };
  if (to > istDay(now)) return { error: 'The billing period cannot end in the future.' };
  if ((period.end - period.start) / DAY_MS > MAX_PERIOD_DAYS) {
    return { error: `A billing period covers at most ${MAX_PERIOD_DAYS} days.` };
  }
  return period;
}

/* ── Restaurants ────────────────────────────────────────────────────────── */

/** Everything a restaurant's statement prints, for a period or for named orders. */
export async function vendorStatementData(restaurantId, period, { orderIds, now } = {}) {
  const restaurant = await Restaurant.findById(restaurantId).lean();
  if (!restaurant) return { missing: true };

  const orders = await Order.find(orderIds
    ? { _id: { $in: orderIds } }
    : {
      restaurantId: restaurant._id,
      status: { $in: ['Delivered', 'Cancelled'] },
      createdAt: { $gte: period.start, $lte: period.end },
    }).sort({ createdAt: 1 }).limit(MAX_ORDERS + 1).lean();
  if (orders.length > MAX_ORDERS) return { tooMany: true };

  const ids = orders.map((o) => o._id);
  const [refunds, logs, settings, kyc] = await Promise.all([
    ids.length
      ? Refund.find({ orderId: { $in: ids }, refundStatus: 'approved' }).select('orderId refundAmount').lean()
      : [],
    ids.length
      ? PaymentLog.find({ orderId: { $in: ids }, method: { $exists: true } }).select('orderId method').lean()
      : [],
    Settings.getSettings(),
    VendorKYC.findOne({ $or: [{ restaurantId: restaurant._id }, { vendorId: restaurant.owner }] }).lean(),
  ]);

  const methods = {};
  logs.forEach((l) => { methods[String(l.orderId)] = l.method; });

  const gst = settings?.taxConfiguration?.gst;
  const platform = {
    gstEnabled: gst?.enabled !== false,
    gstPercent: gst?.enabled === false ? 0 : gst?.percentage ?? 5,
  };

  // Whichever bank record the vendor actually filled in, nearest to the restaurant first.
  const bank = restaurant.bankDetails?.accountNumber
    ? restaurant.bankDetails
    : restaurant.settlementInfo?.bankDetails?.accountNumber
      ? restaurant.settlementInfo.bankDetails
      : kyc?.bankInfo
        ? { ...kyc.bankInfo, ifsc: kyc.bankInfo.ifscCode }
        : {};
  const records = restaurant.documentRecords || {};
  const recordOf = (key) => (records instanceof Map ? records.get(key) : records[key]);

  const data = buildVendorStatementData({
    restaurant,
    bank,
    accountType: kyc?.bankInfo?.accountType || '',
    identity: { gstin: restaurant.gstInfo?.gstNumber || recordOf('gst')?.number || '' },
    period: { from: period.start, to: period.end },
    orders,
    refunds,
    methods,
    platform,
    ...(now ? { now } : {}),
  });
  return { data, restaurant, orders };
}

/* ── Delivery partners ──────────────────────────────────────────────────── */

/** Partners are in `users` or, for older ones, `deliveryboys`. */
const findRider = async (riderId) =>
  (await User.findOne({ _id: riderId, role: 'rider' }).lean()) || DeliveryBoy.findById(riderId).lean();

/** Everything a partner's statement prints, for a period or for named deliveries. */
export async function riderStatementData(riderId, period, { earningIds, bonusTimes, now } = {}) {
  const rider = await findRider(riderId);
  if (!rider) return { missing: true };

  const range = { $gte: period.start, $lte: period.end };
  const [earnings, wallet, withdrawals, bank, assigned, cancelled, rejected, escalated] = await Promise.all([
    RiderEarning.find(earningIds ? { _id: { $in: earningIds } } : { riderId, createdAt: range })
      .sort({ createdAt: 1 })
      .populate('orderId', 'orderNumber tip')
      .lean(),
    RiderWallet.findOne({ riderId }).lean(),
    RiderWithdrawal.find({ riderId, status: 'processed', processedAt: range }).sort({ processedAt: 1 }).lean(),
    RiderBankAccount.findOne({ riderId }).sort({ createdAt: -1 }).lean(),
    Order.countDocuments({ riderId, createdAt: range }),
    Order.countDocuments({ riderId, createdAt: range, status: 'Cancelled' }),
    Order.countDocuments({ declinedRiderIds: riderId, createdAt: range }),
    Order.countDocuments({ riderId, createdAt: range, disputeStatus: { $in: ['open', 'resolved'] } }),
  ]);

  const named = bonusTimes && new Set(bonusTimes.map((at) => new Date(at).getTime()));
  const bonuses = (wallet?.bonusLedger || []).filter((e) => e.type === 'converted'
    && (named ? named.has(new Date(e.at).getTime()) : e.at >= period.start && e.at <= period.end));

  const data = buildStatementData({
    rider,
    period: { from: period.start, to: period.end, generatedAt: now || new Date() },
    earnings: earnings.map((e) => ({
      ...e,
      orderNumber: e.incentiveProgressId ? 'Incentive' : e.referralType ? 'Referral' : e.orderId?.orderNumber || '',
      tip: e.orderId?.tip || 0,
    })),
    bonus: bonuses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0),
    withdrawals,
    bank: bank || rider.bankDetails || {},
    stats: { total: assigned + rejected, accepted: assigned, rejected, cancelled, escalations: escalated },
  });
  return { data, rider, earnings };
}

/* ── Process Payment ────────────────────────────────────────────────────── */

/**
 * Saves a statement. A period worked through twice gets a second number for
 * what the first left out; losing a race to another admin returns null.
 */
async function issue(number, fields) {
  const again = await PaymentStatement.countDocuments({ number: new RegExp(`^${escaped(number)}(-\\d+)?$`) });
  try {
    return await PaymentStatement.create({ ...fields, number: again ? `${number}-${again + 1}` : number });
  } catch (error) {
    if (error?.code === 11000) return null;
    throw error;
  }
}

/** One row in the console's invoice list for each delivered order that has none. */
async function recordOrderInvoices(restaurant, orders) {
  const delivered = orders.filter((o) => o.status === 'Delivered' && o.userId);
  const known = new Set(
    (await Invoice.distinct('orderId', { orderId: { $in: delivered.map((o) => o._id) } })).map(String)
  );
  const paidBy = { cod: 'cash', cash: 'cash', card: 'card', wallet: 'wallet' };
  const positive = (value) => Math.max(0, round2(value));

  const rows = delivered.filter((o) => !known.has(String(o._id))).map((order) => {
    const a = order.deliveryAddress || {};
    // The invoice only takes a complete address; the PDF prints whatever there is.
    const address = a.street && a.city && a.state && a.zipCode
      ? { street: a.street, city: a.city, state: a.state, zipCode: String(a.zipCode) }
      : undefined;
    const paid = order.paymentStatus === 'refunded' ? 'refunded' : 'paid';
    const date = deliveredAt(order);
    return {
      invoiceNumber: `INV-${order.orderNumber || order._id}`,
      orderId: order._id,
      customerId: order.userId,
      vendorId: order.restaurantId,
      status: paid,
      paymentStatus: paid,
      billingAddress: address,
      shippingAddress: address,
      lineItems: (order.items || []).map((item) => {
        const quantity = Math.max(1, Number(item.quantity) || 1);
        const unitPrice = positive(item.price);
        return { name: item.name || 'Item', quantity, unitPrice, totalPrice: round2(unitPrice * quantity) };
      }),
      subtotal: positive(order.subtotal),
      taxAmount: positive(order.tax),
      deliveryFee: positive(order.deliveryFee),
      discountAmount: positive(order.discount),
      platformFee: positive(order.platformFee),
      grandTotal: positive(order.total),
      paymentMethod: paidBy[String(order.paymentMethod || '').toLowerCase()] || 'online',
      issueDate: date,
      dueDate: date,
      paidDate: date,
      organizationId: order.organizationId || null,
    };
  });
  if (!rows.length) return 0;
  try {
    return (await Invoice.insertMany(rows, { ordered: false })).length;
  } catch (error) {
    // Another run wrote some of them first; the rest are in.
    if (error?.code === 11000) return error.insertedDocs?.length ?? 0;
    throw error;
  }
}

async function issueForRestaurant(restaurantId, orderIds, period, adminId) {
  const built = await vendorStatementData(restaurantId, period, { orderIds });
  if (built.missing) return { skipped: 'The restaurant no longer exists.' };
  if (built.tooMany) return { skipped: 'Too many orders for one statement. Choose a shorter period.' };
  const { data, restaurant, orders } = built;
  // The invoices first: if they fail, no statement claims the orders and a second run picks them up.
  const invoices = await recordOrderInvoices(restaurant, orders);
  const { A, B, net } = data.summary;
  const gross = round2(A + B);
  const statement = await issue(data.bill.number, {
    payeeType: 'vendor',
    restaurantId,
    payeeName: restaurant.name || '',
    from: period.from,
    to: period.to,
    orderIds,
    deliveredCount: data.counts.completed,
    gross,
    deductions: round2(gross - net),
    net,
    generatedBy: adminId,
  });
  if (!statement) return { skipped: 'Already being processed by someone else.' };
  return { statement, invoices, notify: restaurant.owner };
}

async function issueForRider(riderId, earningIds, bonusTimes, period, adminId) {
  const built = await riderStatementData(riderId, period, { earningIds, bonusTimes });
  if (built.missing) return { skipped: 'The delivery partner no longer exists.' };
  const { data, rider, earnings } = built;
  const { totalEarning, incentive, tips, bonus, netPayable } = data.summary;
  const gross = round2(totalEarning + incentive + tips + bonus);
  const statement = await issue(data.bill.number, {
    payeeType: 'rider',
    riderId,
    payeeName: rider.name || '',
    from: period.from,
    to: period.to,
    earningIds,
    bonusTimes,
    deliveredCount: earnings.filter((e) => !e.incentiveProgressId && !e.referralType).length,
    gross,
    deductions: round2(gross - netPayable),
    net: netPayable,
    generatedBy: adminId,
  });
  if (!statement) return { skipped: 'Already being processed by someone else.' };
  return { statement, invoices: 0, notify: riderId };
}

const groupBy = (rows, key) => {
  const groups = new Map();
  rows.forEach((row) => {
    const id = String(row[key]);
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  });
  return groups;
};

/** The ids among `ids` that an earlier statement already covers. */
const alreadyOn = async (field, ids) => new Set(
  (await PaymentStatement.distinct(field, { [field]: { $in: ids } })).map(String)
);

const namesOf = async (Model, ids) => new Map(
  (await Model.find({ _id: { $in: ids } }).select('name').lean()).map((row) => [String(row._id), row.name])
);

/** Bonuses credited in the period that no statement has counted, by partner. */
async function openBonuses(period, riderId) {
  const inPeriod = (e) => e.type === 'converted' && e.at >= period.start && e.at <= period.end;
  const wallets = await RiderWallet.find({
    ...(riderId ? { riderId } : {}),
    bonusLedger: { $elemMatch: { type: 'converted', at: { $gte: period.start, $lte: period.end } } },
  }).select('riderId bonusLedger').lean();

  const open = new Map();
  for (const wallet of wallets) {
    const counted = new Set(
      (await PaymentStatement.distinct('bonusTimes', { riderId: wallet.riderId })).map((at) => new Date(at).getTime())
    );
    const times = wallet.bonusLedger.filter(inPeriod).map((e) => e.at)
      .filter((at) => !counted.has(new Date(at).getTime()));
    if (times.length) open.set(String(wallet.riderId), times);
  }
  return open;
}

/**
 * Issues the documents for a billing period.
 *
 * `payees` is 'all', 'vendors' or 'riders'. Orders already on an earlier
 * statement are left out, so running it twice, or over overlapping days,
 * never bills the same order again. `riderId` limits it to one partner.
 */
export async function processPayment({ period, payees = 'all', adminId = null, riderId = null }) {
  const range = { $gte: period.start, $lte: period.end };
  const result = { statements: [], orderInvoices: 0, skipped: [] };
  const notices = [];

  const take = async (name, work) => {
    try {
      const done = await work();
      if (done.skipped) {
        result.skipped.push({ name, reason: done.skipped });
        return;
      }
      result.statements.push(done.statement);
      result.orderInvoices += done.invoices;
      notices.push([done.notify, done.statement]);
    } catch (error) {
      // One payee with bad data must not stop everybody else's statement.
      console.error(`[process-payment] ${name} failed:`, error?.message || error);
      result.skipped.push({ name, reason: 'The documents could not be generated.' });
    }
  };

  if (payees !== 'riders') {
    const orders = await Order.find({ status: { $in: ['Delivered', 'Cancelled'] }, createdAt: range })
      .select('_id restaurantId').lean();
    const billed = await alreadyOn('orderIds', orders.map((o) => o._id));
    const open = groupBy(orders.filter((o) => o.restaurantId && !billed.has(String(o._id))), 'restaurantId');
    const names = await namesOf(Restaurant, [...open.keys()]);
    for (const [id, rows] of open) {
      await take(names.get(id) || 'Restaurant', () =>
        issueForRestaurant(id, rows.map((o) => o._id), period, adminId));
    }
  }

  if (payees !== 'vendors') {
    const earnings = await RiderEarning.find({
      ...(riderId ? { riderId } : {}), createdAt: range, status: { $ne: 'reversed' },
    })
      .select('_id riderId').lean();
    const billed = await alreadyOn('earningIds', earnings.map((e) => e._id));
    const open = groupBy(earnings.filter((e) => e.riderId && !billed.has(String(e._id))), 'riderId');
    const bonuses = await openBonuses(period, riderId);
    // A partner can have a bonus to be paid and no deliveries in the period.
    const ids = [...new Set([...open.keys(), ...bonuses.keys()])];
    const names = await namesOf(User, ids);
    for (const id of ids) {
      await take(names.get(id) || 'Delivery partner', () =>
        issueForRider(id, (open.get(id) || []).map((e) => e._id), bonuses.get(id) || [], period, adminId));
    }
  }

  // The documents are already in the apps; the alerts do not hold up the answer.
  void Promise.allSettled(notices.filter(([to]) => to).map(([to, statement]) =>
    pushNotificationService.sendToUser(
      String(to),
      {
        title: 'Payment statement ready',
        body: `Your statement for ${statement.from} to ${statement.to} is in the Payment section.`,
      },
      { type: 'payment_statement', statementId: String(statement._id) }
    )));

  return result;
}

/**
 * The statement that goes with a partner's withdrawal being paid: everything
 * they earned that is not on one yet. Never throws; the payment stands anyway.
 */
export async function issueForPaidRider(riderId, adminId = null) {
  try {
    const now = new Date();
    const period = billingPeriod(istDay(new Date(now.getTime() - (MAX_PERIOD_DAYS - 1) * DAY_MS)), istDay(now), now);
    return await processPayment({ period, payees: 'riders', riderId, adminId });
  } catch (error) {
    console.error('[payment-statement] after withdrawal failed:', error?.message || error);
    return null;
  }
}

/* ── The documents of one statement ─────────────────────────────────────── */

const feeInvoiceNumber = (statement) => statement.number.replace(/^VPS-/, 'VTI-');

/** What can be opened for a statement. */
function documentsOf(statement) {
  const rider = statement.payeeType === 'rider';
  const documents = [{
    type: 'statement',
    part: 1,
    title: rider ? 'Payout invoice & earnings statement' : 'Payment statement',
    detail: statement.number,
  }];
  if (rider) return documents;

  documents.push({
    type: 'fee_invoice', part: 1, title: 'Tax invoice for Reditoe fees', detail: feeInvoiceNumber(statement),
  });
  const count = statement.deliveredCount || 0;
  for (let part = 1; (part - 1) * INVOICES_PER_FILE < count; part += 1) {
    const first = (part - 1) * INVOICES_PER_FILE + 1;
    const last = Math.min(part * INVOICES_PER_FILE, count);
    documents.push({
      type: 'order_invoices',
      part,
      title: 'Order invoices',
      detail: count > INVOICES_PER_FILE
        ? `Orders ${first} to ${last} of ${count}`
        : `${count} ${count === 1 ? 'order' : 'orders'}`,
    });
  }
  return documents;
}

export const statementView = (row) => ({
  id: String(row._id),
  number: row.number,
  payeeType: row.payeeType,
  payeeName: row.payeeName,
  from: row.from,
  to: row.to,
  orders: row.deliveredCount,
  gross: row.gross,
  deductions: row.deductions,
  net: row.net,
  generatedAt: row.createdAt,
  documents: documentsOf(row),
});

/** One document as { buffer, filename }, or null when the statement has no such document. */
export async function renderDocument(statement, type, part = 1) {
  if (!documentsOf(statement).some((d) => d.type === type && d.part === part)) return null;
  const period = daysOf(statement.from, statement.to);
  const now = statement.createdAt;

  if (statement.payeeType === 'rider') {
    const { data } = await riderStatementData(statement.riderId, period, {
      earningIds: statement.earningIds, bonusTimes: statement.bonusTimes, now,
    });
    if (!data) return null;
    data.bill.number = statement.number;
    return { buffer: renderRiderStatement(data), filename: `${statement.number}.pdf` };
  }

  const { data, restaurant, orders } = await vendorStatementData(statement.restaurantId, period, {
    orderIds: statement.orderIds, now,
  });
  if (!data) return null;
  if (type === 'order_invoices') {
    const delivered = orders.filter((o) => o.status === 'Delivered')
      .slice((part - 1) * INVOICES_PER_FILE, part * INVOICES_PER_FILE);
    const customers = new Map(
      (await User.find({ _id: { $in: delivered.map((o) => o.userId) } }).select('name phone').lean())
        .map((user) => [String(user._id), user])
    );
    return {
      buffer: renderRestaurantInvoices(delivered.map((order) => buildInvoiceData(order, {
        restaurant, customer: customers.get(String(order.userId)),
      }))),
      filename: `${statement.number}-order-invoices${part > 1 ? `-${part}` : ''}.pdf`,
    };
  }
  data.bill.number = statement.number;
  data.invoice.number = feeInvoiceNumber(statement);
  return type === 'fee_invoice'
    ? { buffer: renderVendorFeeInvoice(data), filename: `${data.invoice.number}.pdf` }
    : { buffer: renderVendorStatement(data), filename: `${statement.number}.pdf` };
}
