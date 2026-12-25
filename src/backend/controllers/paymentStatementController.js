/**
 * Process Payment, and the documents it issues.
 *
 *   admin    runs it, and sees every statement
 *   vendor   the statements of their own restaurant
 *   rider    their own statements
 *
 * The apps open a PDF in the phone's viewer, which sends no login header, so
 * they ask for a signed link first - as invoices already do.
 */
import PaymentStatement from '../models/PaymentStatement.js';
import {
  billingPeriod, isId, processPayment, renderDocument, statementView,
} from '../services/paymentStatementService.js';
import { signPaymentDocumentToken, verifyPaymentDocumentToken } from '../utils/jwt.js';
import { escapeRegex } from '../utils/escapeRegex.js';

const fail = (res, status, message) => res.status(status).json({ status: 'error', message });

const broke = (res, error, what) => {
  console.error(`[payment-statement] ${what} failed:`, error?.message || error);
  return fail(res, 500, 'Something went wrong. Please try again.');
};

const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

async function sendDocument(res, statement, type, part, { inline = false } = {}) {
  const file = statement && (await renderDocument(statement, String(type || 'statement'), Number(part) || 1));
  if (!file) return fail(res, 404, 'Document not found');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${inline ? 'inline' : 'attachment'}; filename="${file.filename.replace(/[^\w.-]/g, '')}"`);
  res.setHeader('Content-Length', file.buffer.length);
  res.setHeader('Cache-Control', 'private, no-store');
  return res.send(file.buffer);
}

/* ── Admin ──────────────────────────────────────────────────────────────── */

/** POST /admin/invoices/process-payment { from, to, payees: 'all' | 'vendors' | 'riders' } */
export const runProcessPayment = async (req, res) => {
  try {
    const { from, to, payees = 'all' } = req.body || {};
    if (!['all', 'vendors', 'riders'].includes(payees)) {
      return fail(res, 400, 'Choose vendors, delivery partners, or both.');
    }
    const period = billingPeriod(from, to);
    if (period.error) return fail(res, 400, period.error);

    const result = await processPayment({ period, payees, adminId: req.user?._id || null });
    const vendors = result.statements.filter((s) => s.payeeType === 'vendor').length;
    const riders = result.statements.length - vendors;
    return res.status(result.statements.length ? 201 : 200).json({
      status: 'success',
      message: result.statements.length
        ? `Statements issued to ${plural(vendors, 'vendor')} and ${plural(riders, 'delivery partner')}.`
        : 'Nothing new to process. Every completed order in this period is already on a statement.',
      data: {
        vendors,
        riders,
        orderInvoices: result.orderInvoices,
        skipped: result.skipped,
        statements: result.statements.map(statementView),
      },
    });
  } catch (error) {
    return broke(res, error, 'process payment');
  }
};

/** GET /admin/invoices/payment-statements?payeeType=&search=&page=&limit= */
export const listPaymentStatements = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const filter = {};
    if (['vendor', 'rider'].includes(req.query.payeeType)) filter.payeeType = req.query.payeeType;
    const search = String(req.query.search || '').trim().slice(0, 80).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (search) {
      const like = { $regex: escapeRegex(search), $options: 'i' };
      filter.$or = [{ payeeName: like }, { number: like }];
    }
    const [rows, total] = await Promise.all([
      PaymentStatement.find(filter).sort({ createdAt: -1, _id: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      PaymentStatement.countDocuments(filter),
    ]);
    return res.json({
      status: 'success',
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      data: { statements: rows.map(statementView) },
    });
  } catch (error) {
    return broke(res, error, 'list');
  }
};

/** GET /admin/invoices/payment-statements/:id/file?type=&part= */
export const downloadPaymentDocument = async (req, res) => {
  try {
    const statement = isId(req.params.id) ? await PaymentStatement.findById(req.params.id).lean() : null;
    return await sendDocument(res, statement, req.query.type, req.query.part);
  } catch (error) {
    return broke(res, error, 'admin download');
  }
};

/* ── Vendor and delivery apps ───────────────────────────────────────────── */

const vendorOwn = (req) => ({ payeeType: 'vendor', restaurantId: req.restaurantId });
const riderOwn = (req) => ({ payeeType: 'rider', riderId: req.riderId });

const listOwn = (own) => async (req, res) => {
  try {
    const rows = await PaymentStatement.find(own(req)).sort({ createdAt: -1, _id: -1 }).limit(100).lean();
    return res.json({ status: 'success', data: { statements: rows.map(statementView) } });
  } catch (error) {
    return broke(res, error, 'own list');
  }
};

const linkOwn = (own, base) => async (req, res) => {
  try {
    const statement = isId(req.params.id)
      ? await PaymentStatement.findOne({ ...own(req), _id: req.params.id }).select('_id').lean()
      : null;
    if (!statement) return fail(res, 404, 'Document not found');
    const token = signPaymentDocumentToken({
      statementId: statement._id,
      type: String(req.query.type || 'statement'),
      part: Number(req.query.part) || 1,
    });
    return res.json({
      status: 'success',
      data: { url: `${req.protocol}://${req.get('host')}${base}/payment-file/${token}`, expiresInSeconds: 600 },
    });
  } catch (error) {
    return broke(res, error, 'link');
  }
};

export const listVendorStatements = listOwn(vendorOwn);
export const listRiderStatements = listOwn(riderOwn);
export const linkVendorDocument = linkOwn(vendorOwn, '/api/vendor');
export const linkRiderDocument = linkOwn(riderOwn, '/api/rider');

/** GET /api/{vendor,rider}/payment-file/:token - no login header; the signed token is the proof. */
export const openPaymentDocument = async (req, res) => {
  let claims;
  try {
    claims = verifyPaymentDocumentToken(req.params.token);
  } catch {
    return fail(res, 401, 'This link has expired. Please open the document again.');
  }
  try {
    const statement = await PaymentStatement.findById(claims.statementId).lean();
    // ?view=1 shows it in the browser; otherwise it is saved to the phone.
    return await sendDocument(res, statement, claims.type, claims.part, { inline: req.query.view === '1' });
  } catch (error) {
    return broke(res, error, 'link download');
  }
};
