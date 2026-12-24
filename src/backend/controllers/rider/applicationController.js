/**
 * The rider's own view of their application.
 *
 * The mirror of the vendor's: authentication and approval are separate
 * questions. A rider can sign in as soon as they have registered, and what
 * they get is decided here — the dashboard once approved, an explanation
 * before that.
 */

import User from '../../models/User.js';
import { RIDER_DOCUMENT_TYPES } from '../../utils/riderDocuments.js';

const gateFor = (status) => {
  switch (status) {
    case 'approved':
      return { access: 'dashboard', headline: 'Approved' };
    case 'rejected':
      return {
        access: 'rejected',
        headline: 'Application not approved',
        body:
          'Your application was not approved. The reason is below — you can correct your details and submit it again.',
      };
    default:
      return {
        access: 'review',
        headline: 'Application under review',
        body:
          'Your application is currently under review. You will be able to start taking orders once it has been approved.',
      };
  }
};

/**
 * Why it was turned down. The admin console writes the reason on the document
 * it rejected, not on the partner, so both are read.
 */
const rejectionReason = (rider) => {
  if (rider.kycRejectionReason) return rider.kycRejectionReason;
  const refused = RIDER_DOCUMENT_TYPES.map((type) => ({
    label: type.label,
    record: rider.documentRecords?.get(type.key),
  })).filter((entry) => entry.record?.status === 'rejected');
  return (
    refused
      .map(({ label, record }) => `${label}: ${record.note || 'please upload it again'}`)
      .join('. ') || null
  );
};

/**
 * POST /rider/application/resubmit
 *
 * Sends a corrected application back for review. Only from a rejection; an
 * approved partner must not be able to put themselves back in the queue.
 */
export const resubmitMyApplication = async (req, res) => {
  try {
    const riderId = req.riderId || req.user?._id;
    const rider = await User.findOneAndUpdate(
      { _id: riderId, role: 'rider', kycStatus: 'rejected' },
      { $set: { kycStatus: 'pending' }, $unset: { kycRejectionReason: 1 } },
      { new: true }
    ).select('kycStatus');

    if (!rider) {
      return res.status(409).json({
        status: 'error',
        message: 'Your application is not waiting for a correction.',
      });
    }

    res.status(200).json({
      status: 'success',
      message: 'Application sent again. We will review it shortly.',
      data: { applicationStatus: rider.kycStatus },
    });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
};

/**
 * GET /rider/application
 *
 * Available to any signed-in rider, approved or not — it is the one endpoint
 * that has to work before approval.
 */
export const getMyApplication = async (req, res) => {
  try {
    const rider = await User.findById(req.riderId || req.user?._id).select(
      'name kycStatus kycRejectionReason documentRecords createdAt riderId'
    );

    if (!rider) {
      return res.status(404).json({ status: 'error', message: 'Rider not found' });
    }

    const status = rider.kycStatus || 'pending';

    res.status(200).json({
      status: 'success',
      data: {
        riderId: rider.riderId,
        name: rider.name,
        applicationStatus: status,
        reason: status === 'rejected' ? rejectionReason(rider) : null,
        submittedAt: rider.createdAt,
        canResubmit: status === 'rejected',
        ...gateFor(status),
      },
    });
  } catch (error) {
    res.status(500).json({ status: 'error', message: error.message });
  }
};
