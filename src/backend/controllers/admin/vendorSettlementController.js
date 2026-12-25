/**
 * Admin Vendor Settlement Controller
 */
import VendorSettlement from '../../models/VendorSettlement.js';
import User from '../../models/User.js';
import Restaurant from '../../models/Restaurant.js';
import Payout from '../../models/Payout.js';
import settlementService from '../../services/settlementService.js';
import { withdrawalBalance } from '../vendorWithdrawalController.js';
import { escapeRegex } from '../../utils/escapeRegex.js';

/** A day picked in the console, from its first or to its last moment in India. */
const dayEdge = (value, edge) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T${edge === 'end' ? '23:59:59.999' : '00:00:00.000'}+05:30`)
    : new Date(value);

// GET /api/admin/vendor-settlements - Get all settlements
export const getSettlements = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      status,
      vendorId,
      restaurantId,
      startDate,
      endDate,
      search,
      sortBy = 'createdAt',
      sortOrder = 'desc'
    } = req.query;

    const filter = {};
    
    // The console's filter says "settled"; the document says "paid".
    if (status && status !== 'all') filter.status = status === 'settled' ? 'paid' : status;
    if (search) {
      const term = escapeRegex(String(search).trim());
      const restaurants = await Restaurant.find({ name: { $regex: term, $options: 'i' } }).select('_id').lean();
      filter.$or = [
        { settlementNumber: { $regex: term, $options: 'i' } },
        { restaurantId: { $in: restaurants.map((r) => r._id) } },
      ];
    }
    if (vendorId) filter.vendorId = vendorId;
    if (restaurantId) filter.restaurantId = restaurantId;

    // Date range filter
    if (startDate || endDate) {
      if (startDate) filter['settlementPeriod.startDate'] = { $gte: new Date(startDate) };
      if (endDate) filter['settlementPeriod.endDate'] = { $lte: new Date(endDate) };
    }

    const sortOptions = {};
    sortOptions[sortBy] = sortOrder === 'desc' ? -1 : 1;

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const rows = await VendorSettlement.find(filter)
      .select('-items')
      .populate('vendorId', 'name email phone')
      .populate('restaurantId', 'name image address')
      .populate('approvalInfo.approvedBy', 'name email')
      .populate('processingInfo.processedBy', 'name email')
      .sort(sortOptions)
      .skip(skip)
      .limit(parseInt(limit))
      .lean();

    /*
     * The console reads periodStart / periodEnd / amount / netAmount /
     * reference. The document nests them under settlementPeriod and summary,
     * so the list showed no dates and every amount as zero.
     */
    const settlements = rows.map((row) => ({
      ...row,
      periodStart: row.settlementPeriod?.startDate,
      periodEnd: row.settlementPeriod?.endDate,
      amount: row.summary?.grossRevenue ?? 0,
      netAmount: row.summary?.finalAmount ?? 0,
      reference: row.settlementNumber,
    }));

    const total = await VendorSettlement.countDocuments(filter);

    res.json({
      success: true,
      status: 'success',
      total,
      page: parseInt(page),
      totalPages: Math.max(1, Math.ceil(total / parseInt(limit))),
      data: {
        settlements,
        pagination: {
          current: parseInt(page),
          pages: Math.ceil(total / parseInt(limit)),
          total,
          limit: parseInt(limit)
        }
      }
    });
  } catch (error) {    res.status(500).json({
      success: false,
      message: 'Failed to fetch settlements',
      error: error.message
    });
  }
};

// GET /api/admin/vendor-settlements/summary - Get settlements summary
export const getSettlementSummary = async (req, res) => {
  try {
    const summary = await VendorSettlement.aggregate([
      {
        $group: {
          _id: '$status',
          count: { $sum: 1 },
          totalAmount: { $sum: '$summary.finalAmount' }
        }
      }
    ]);

    const totalSettlements = await VendorSettlement.countDocuments();
    const totalAmount = await VendorSettlement.aggregate([
      { $group: { _id: null, total: { $sum: '$summary.finalAmount' } } }
    ]);

    res.json({
      success: true,
      data: {
        summary,
        totals: {
          count: totalSettlements,
          amount: totalAmount[0]?.total || 0
        }
      }
    });
  } catch (error) {    res.status(500).json({
      success: false,
      message: 'Failed to fetch settlement summary',
      error: error.message
    });
  }
};

// GET /api/admin/vendor-settlements/:id - Get single settlement
export const getSettlementById = async (req, res) => {
  try {
    const { id } = req.params;

    const settlement = await VendorSettlement.findById(id)
      .populate('vendorId', 'name email phone')
      .populate('restaurantId', 'name')
      .populate('approvalInfo.approvedBy', 'name email')
      .populate('processingInfo.processedBy', 'name email');

    if (!settlement) {
      return res.status(404).json({
        success: false,
        message: 'Settlement not found'
      });
    }

    res.json({
      success: true,
      data: { settlement }
    });
  } catch (error) {    res.status(500).json({
      success: false,
      message: 'Failed to fetch settlement',
      error: error.message
    });
  }
};

// POST /api/admin/vendor-settlements/generate - Generate new settlement
//
// The sums come from the settlement service, which uses the terms agreed with
// this restaurant and leaves out orders an earlier settlement already covers.
// This used its own sums before: a flat commission, and no check for orders
// already settled, so two overlapping periods paid the same orders twice.
export const generateSettlement = async (req, res) => {
  try {
    const { restaurantId, startDate, endDate } = req.body;

    if (!restaurantId || !startDate || !endDate) {
      return res.status(400).json({
        success: false,
        message: 'Choose a restaurant, a start date and an end date'
      });
    }

    const from = dayEdge(startDate, 'start');
    const to = dayEdge(endDate, 'end');
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
      return res.status(400).json({
        success: false,
        message: 'The start date must be before the end date'
      });
    }

    const restaurant = await Restaurant.findById(restaurantId);
    if (!restaurant) {
      return res.status(400).json({
        success: false,
        message: 'Invalid restaurant'
      });
    }

    const vendor = await User.findById(restaurant.owner);
    if (!vendor) {
      return res.status(400).json({
        success: false,
        message: 'This restaurant has no owner account to settle with'
      });
    }
    const vendorId = vendor._id;

    const { items: settlementItems, summary } = await settlementService.calculateVendorPayable(
      restaurant._id,
      from,
      to
    );

    if (settlementItems.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'No delivered orders in these dates are still waiting to be settled'
      });
    }

    const bank = [
      restaurant.bankDetails,
      restaurant.settlementInfo?.bankDetails,
      vendor.bankDetails,
    ].find((entry) => entry?.accountNumber);

    const count = await VendorSettlement.countDocuments();
    const settlementNumber = `SET-${Date.now()}-${count + 1}`;

    const settlement = new VendorSettlement({
      settlementNumber,
      vendorId,
      restaurantId,
      settlementPeriod: {
        startDate: from,
        endDate: to,
      },
      status: 'pending',
      items: settlementItems,
      summary,
      bankDetails: {
        accountHolderName: bank?.accountHolderName || vendor.name || 'Not provided',
        accountNumber: bank?.accountNumber || 'Not provided',
        bankName: bank?.bankName || 'Not provided',
        ifsc: bank?.ifsc || bank?.ifscCode || 'Not provided',
        branchName: bank?.branchName || bank?.branch || '',
      },
      autoGenerated: false,
      dueDate: new Date(to.getTime() + 3 * 24 * 60 * 60 * 1000),
    });

    await settlement.save();

    const populatedSettlement = await VendorSettlement.findById(settlement._id)
      .populate('vendorId', 'name email phone')
      .populate('restaurantId', 'name');

    res.status(201).json({
      success: true,
      message: 'Settlement generated successfully',
      data: { settlement: populatedSettlement }
    });
  } catch (error) {    console.error('Settlement generation error:', error);
    res.status(500).json({
      success: false,
      message: 'Failed to generate settlement',
      error: error.message
    });
  }
};

// PATCH /api/admin/vendor-settlements/:id/approve - Approve settlement
export const approveSettlement = async (req, res) => {
  try {
    const { id } = req.params;
    const { approvalNotes } = req.body;

    const settlement = await VendorSettlement.findById(id);
    if (!settlement) {
      return res.status(404).json({
        success: false,
        message: 'Settlement not found'
      });
    }

    if (settlement.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: 'Only pending settlements can be approved'
      });
    }

    await settlement.approve(req.user.id, approvalNotes);

    const updatedSettlement = await VendorSettlement.findById(id)
      .populate('vendorId', 'name email phone')
      .populate('restaurantId', 'name')
      .populate('approvalInfo.approvedBy', 'name email');

    res.json({
      success: true,
      message: 'Settlement approved successfully',
      data: { settlement: updatedSettlement }
    });
  } catch (error) {    res.status(500).json({
      success: false,
      message: 'Failed to approve settlement',
      error: error.message
    });
  }
};

// PATCH /api/admin/vendor-settlements/:id/process - Process/settle payment
export const processSettlement = async (req, res) => {
  try {
    const { id } = req.params;
    const { 
      transactionId, 
      paymentMethod, 
      utrNumber, 
      referenceNumber, 
      processingNotes 
    } = req.body;

    const settlement = await VendorSettlement.findById(id);
    if (!settlement) {
      return res.status(404).json({
        success: false,
        message: 'Settlement not found'
      });
    }

    if (settlement.status !== 'approved') {
      return res.status(400).json({
        success: false,
        message: 'Only approved settlements can be processed'
      });
    }

    /*
     * An approved settlement is also what the restaurant withdraws from in its
     * app. Once they have asked for that money, sending it here as well would
     * pay them twice.
     */
    const { withdrawable } = await withdrawalBalance(settlement.vendorId);
    if ((settlement.summary?.finalAmount || 0) > withdrawable) {
      return res.status(400).json({
        success: false,
        message:
          'The restaurant has already asked for this money in its app. Pay it from Vendor Withdrawals instead.'
      });
    }

    const paymentInfo = {
      transactionId,
      paymentMethod,
      utrNumber,
      referenceNumber,
    };

    await settlement.process(req.user.id, paymentInfo, processingNotes);

    // So it shows under Vendor Payouts, which lists what was sent.
    await Payout.create({
      restaurantId: settlement.restaurantId,
      orderIds: settlement.items.map((item) => item.orderId),
      grossAmount: settlement.summary.grossRevenue,
      commissionAmount: settlement.summary.totalCommission,
      netAmount: settlement.summary.finalAmount,
      status: 'completed',
      payoutMethod: 'bank',
      transactionId: transactionId || utrNumber,
      notes: `Settlement ${settlement.settlementNumber}`,
    });

    const updatedSettlement = await VendorSettlement.findById(id)
      .populate('vendorId', 'name email phone')
      .populate('restaurantId', 'name')
      .populate('processingInfo.processedBy', 'name email');

    res.json({
      success: true,
      message: 'Settlement processed successfully',
      data: { settlement: updatedSettlement }
    });
  } catch (error) {    res.status(500).json({
      success: false,
      message: 'Failed to process settlement',
      error: error.message
    });
  }
};

// PATCH /api/admin/vendor-settlements/:id/reject - Reject settlement
export const rejectSettlement = async (req, res) => {
  try {
    const { id } = req.params;
    const { failureReason } = req.body;

    if (!failureReason) {
      return res.status(400).json({
        success: false,
        message: 'Rejection reason is required'
      });
    }

    const settlement = await VendorSettlement.findById(id);
    if (!settlement) {
      return res.status(404).json({
        success: false,
        message: 'Settlement not found'
      });
    }

    if (settlement.status !== 'pending') {
      return res.status(400).json({
        success: false,
        message: 'Only a settlement still waiting for approval can be rejected'
      });
    }

    settlement.status = 'failed';
    settlement.failureReason = failureReason;
    await settlement.save();

    const updatedSettlement = await VendorSettlement.findById(id)
      .populate('vendorId', 'name email phone')
      .populate('restaurantId', 'name');

    res.json({
      success: true,
      message: 'Settlement rejected successfully',
      data: { settlement: updatedSettlement }
    });
  } catch (error) {    res.status(500).json({
      success: false,
      message: 'Failed to reject settlement',
      error: error.message
    });
  }
};

// GET /api/admin/vendor-settlements/:id/documents/:type - Download settlement document
export const downloadSettlementDocument = async (req, res) => {
  try {
    const { id, type } = req.params;

    const settlement = await VendorSettlement.findById(id);
    if (!settlement) {
      return res.status(404).json({
        success: false,
        message: 'Settlement not found'
      });
    }

    const document = settlement.documents.find(doc => doc.type === type);
    if (!document) {
      return res.status(404).json({
        success: false,
        message: 'Document not found'
      });
    }

    // In a real implementation, you would serve the actual file
    // For now, return the document info
    res.json({
      success: true,
      data: { document }
    });
  } catch (error) {    res.status(500).json({
      success: false,
      message: 'Failed to download document',
      error: error.message
    });
  }
};
