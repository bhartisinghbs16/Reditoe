import express from 'express';
import ActivityLog from '../models/ActivityLog.js';
import User from '../models/User.js';
import { escapeRegex } from '../utils/escapeRegex.js';
import { adminProtect } from '../middleware/adminAuth.js';
import { requireSection } from '../middleware/rbac.js';

const router = express.Router();

/** Which part of the console each admin address belongs to. */
const MODULES = {
  orders: ['orders', 'refunds', 'disputes'],
  customers: ['users', 'user-support', 'vendor-support'],
  restaurants: ['restaurants', 'menu-items', 'reviews', 'vendor-analytics', 'service-areas'],
  riders: ['riders', 'delivery-boys', 'incentives'],
  finance: ['payments', 'payouts', 'invoices', 'gst', 'vendor-settlements', 'rider-withdrawals', 'vendor-withdrawals'],
  marketing: ['marketing', 'campaigns', 'coupons', 'notifications', 'emails'],
  system: ['settings', 'rbac', 'auth', 'tasks', 'backups', 'files', 'cache', 'organizations', 'bulk-operations'],
};
const MODULE_OF = new Map(
  Object.entries(MODULES).flatMap(([module, sections]) => sections.map((section) => [section, module]))
);
const METHODS = { create: 'POST', update: '(PUT|PATCH)', delete: 'DELETE' };
const DID = { POST: 'create', PUT: 'update', PATCH: 'update', DELETE: 'delete' };
const VERB = { create: 'Added or ran', update: 'Changed', delete: 'Removed' };

/**
 * An entry as a person would say it.
 *
 * It is stored as "PATCH /api/admin/orders/6b2e.../status", which carries the
 * method, the section and what was touched, but is not something to read down a
 * page. Entries written any other way keep the words they were saved with.
 */
function readable(log) {
  const row = log.toObject();
  const match = /^(POST|PUT|PATCH|DELETE) \/api\/admin\/([^/]+)(.*)$/.exec(row.description || '');
  if (!match) {
    const login = /login/.test(row.actionType || '');
    return {
      ...row,
      action: login ? 'login' : row.actionType,
      module: login ? 'system' : undefined,
      createdAt: row.createdAt ?? row.timestamp,
    };
  }
  const [, method, section, rest] = match;
  const action = DID[method];
  const words = rest
    .split('/')
    .filter((part) => part && !/^[0-9a-f]{24}$/i.test(part))
    .map((part) => part.replace(/-/g, ' '));
  const id = /[0-9a-f]{24}/i.exec(rest)?.[0];
  return {
    ...row,
    action,
    module: MODULE_OF.get(section) ?? 'system',
    description:
      `${VERB[action]} ${[section.replace(/-/g, ' '), ...words].join(' · ')}` +
      (id ? ` (ref ${id.slice(-6).toUpperCase()})` : ''),
    createdAt: row.createdAt ?? row.timestamp,
  };
}
router.use(adminProtect, requireSection('settings'));

// Get all activity logs with pagination and filtering
router.get('/', async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 50;
    const skip = (page - 1) * limit;
    
    const { actionType, userId, status, severity, startDate, endDate } = req.query;

    let query = {};
    
    if (actionType) {
      query.actionType = actionType;
    }

    const { module, action } = req.query;
    const must = [];
    if (action === 'login') query.actionType = 'admin_login';
    if (METHODS[action]) must.push({ description: { $regex: `^${METHODS[action]} ` } });
    if (MODULES[module]) {
      const sections = { description: { $regex: `^[A-Z]+ /api/admin/(${MODULES[module].join('|')})(/|$)` } };
      must.push(module === 'system' ? { $or: [sections, { actionType: 'admin_login' }] } : sections);
    }
    const search = String(req.query.search || '').trim();
    if (search) {
      const like = { $regex: escapeRegex(search), $options: 'i' };
      const actors = await User.find({ $or: [{ name: like }, { email: like }] })
        .select('_id')
        .limit(200)
        .lean();
      must.push({
        $or: [{ description: like }, { ipAddress: like }, { userId: { $in: actors.map((row) => row._id) } }],
      });
    }
    if (must.length) query.$and = must;
    
    if (userId) {
      query.userId = userId;
    }
    
    if (status) {
      query.status = status;
    }
    
    if (severity) {
      query.severity = severity;
    }
    
    if (startDate || endDate) {
      query.timestamp = {};
      if (startDate) {
        query.timestamp.$gte = new Date(startDate);
      }
      if (endDate) {
        query.timestamp.$lte = new Date(endDate);
      }
    }

    const logs = await ActivityLog.find(query)
      .populate('userId', 'name email role')
      .sort({ timestamp: -1 })
      .skip(skip)
      .limit(limit);

    const total = await ActivityLog.countDocuments(query);

    res.json({
      status: 'success',
      total,
      page,
      totalPages: Math.max(1, Math.ceil(total / limit)),
      data: logs.map(readable),
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: error.message
    });
  }
});

// Get activity log by ID
router.get('/:id', async (req, res) => {
  try {
    const log = await ActivityLog.findById(req.params.id)
      .populate('userId', 'name email role');

    if (!log) {
      return res.status(404).json({
        status: 'error',
        message: 'Activity log not found'
      });
    }

    res.json({
      status: 'success',
      data: log
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: error.message
    });
  }
});

// Get activity statistics
router.get('/stats/summary', async (req, res) => {
  try {
    const { days = 7 } = req.query;
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - parseInt(days));

    const stats = await ActivityLog.aggregate([
      { $match: { timestamp: { $gte: startDate } } },
      {
        $group: {
          _id: {
            actionType: '$actionType',
            status: '$status',
            severity: '$severity'
          },
          count: { $sum: 1 }
        }
      }
    ]);

    const totalLogs = await ActivityLog.countDocuments({
      timestamp: { $gte: startDate }
    });

    const userActivity = await ActivityLog.aggregate([
      { $match: { timestamp: { $gte: startDate } } },
      {
        $group: {
          _id: '$userId',
          count: { $sum: 1 },
          lastActivity: { $max: '$timestamp' }
        }
      },
      { $sort: { count: -1 } },
      { $limit: 10 },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          as: 'user'
        }
      }
    ]);

    res.json({
      status: 'success',
      data: {
        totalLogs,
        stats,
        topUsers: userActivity
      }
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: error.message
    });
  }
});

// Get activity by action types
router.get('/types/summary', async (req, res) => {
  try {
    const { days = 30 } = req.query;
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - parseInt(days));

    const actionTypes = await ActivityLog.aggregate([
      { $match: { timestamp: { $gte: startDate } } },
      {
        $group: {
          _id: '$actionType',
          count: { $sum: 1 },
          successCount: {
            $sum: { $cond: [{ $eq: ['$status', 'success'] }, 1, 0] }
          },
          failureCount: {
            $sum: { $cond: [{ $eq: ['$status', 'failure'] }, 1, 0] }
          }
        }
      },
      { $sort: { count: -1 } }
    ]);

    res.json({
      status: 'success',
      data: actionTypes
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: error.message
    });
  }
});

export default router;
