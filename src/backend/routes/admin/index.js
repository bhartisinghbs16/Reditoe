/**
 * Admin API routes. All under /api/admin.
 * Public: login, forgot-password, reset-password.
 * All other routes protected by adminProtect.
 */
import express from 'express';
import { adminProtect } from '../../middleware/adminAuth.js';
import { requireSection as can } from '../../middleware/rbac.js';
import { listDeletionRequests } from '../../controllers/accountDeletionController.js';
import { recordAdminActivity } from '../../middleware/activityLogger.js';
import authRoutes, { adminSignInLimit } from './authRoutes.js';
import { getIntegrationStatus } from '../../controllers/admin/adminIntegrationsController.js';
import { getKnownLocations } from '../../controllers/admin/adminLocationsController.js';
import dashboardRoutes from './dashboardRoutes.js';
import ordersRoutes from './ordersRoutes.js';
import ridersRoutes from './ridersRoutes.js';
import menuRoutes from './menuRoutes.js';
import notificationsRoutes from './notificationsRoutes.js';
import restaurantsRoutes from './restaurantsRoutes.js';
import vendorSupportRoutes from './vendorSupportRoutes.js';
import vendorSettlementsRoutes from './vendorSettlementsRoutes.js';
import vendorAnalyticsRoutes from './vendorAnalyticsRoutes.js';
import reviewsRoutes from './reviewsRoutes.js';
import usersRoutes from './usersRoutes.js';
import payoutsRoutes from './payoutsRoutes.js';
import reportsRoutes from './reportsRoutes.js';
import paymentsRoutes from './paymentsRoutes.js';
import settingsRoutes from './settingsRoutes.js';
import gstRoutes from './gstRoutes.js';
import serviceAreaRoutes from './serviceAreaRoutes.js';
import marketingRoutes from './marketingRoutes.js';
import campaignRoutes from './campaignRoutes.js';
import rbacRoutes from './rbacRoutes.js';
import invoiceRoutes from './invoiceRoutes.js';
import reportRoutes from './reportRoutes.js';
import advancedAnalyticsRoutes from './advancedAnalyticsRoutes.js';
import analyticsRoutes from './analytics.js';
import organizationRoutes from './organizationRoutes.js';
import backupRoutes from './backupRoutes.js';
import emailRoutes from './emailRoutes.js';
import fileUploadRoutes from './fileUploadRoutes.js';
import cacheRoutes from './cacheRoutes.js';
import refundRoutes from './refundsRoutes.js';
import disputeRoutes from './disputesRoutes.js';
import tasksRoutes from './tasksRoutes.js';
import globalSearchRoutes from './globalSearchRoutes.js';
import deliveryBoysRoutes from './deliveryBoysRoutes.js';
import ridersTrackingRoutes from './ridersTrackingRoutes.js';
import riderWithdrawalsRoutes from './riderWithdrawalsRoutes.js';
import bulkOperationsRoutes from './bulkOperations.js';
import advancedReportingRoutes from './advancedReporting.js';
import vendorWithdrawalsRoutes from './vendorWithdrawalsRoutes.js';
import adminIncentivesRoutes from './adminIncentivesRoutes.js';
import couponRoutes from './couponRoutes.js';
import userSupportRoutes from './userSupportRoutes.js';

const router = express.Router();

// Direct admin login route for compatibility - mount first
import { adminLogin } from '../../controllers/admin/adminAuthController.js';
router.post('/login', adminSignInLimit, adminLogin);

// Public routes (no auth required) - mount first
router.use('/auth', authRoutes);

// What the API is actually wired up to, read from the API rather than guessed
// from tick-boxes in the settings document.
router.get('/system/integrations', adminProtect, can('settings'), getIntegrationStatus);

// The cities and states this platform actually has data for, for the filters.
router.get('/locations', adminProtect, getKnownLocations);

/*
 * Every admin write leaves a trace.
 *
 * Mounted before the groups so the listener is registered early; it writes
 * after the response, by which time adminProtect has said who was asking.
 */
router.use(recordAdminActivity);

// Protected routes (admin only) - apply adminProtect to each route group
router.get('/account-deletion-requests', adminProtect, can('users'), listDeletionRequests);
router.use('/dashboard', adminProtect, can('dashboard'), dashboardRoutes);
router.use('/orders', adminProtect, can('orders'), ordersRoutes);
router.use('/restaurants', adminProtect, can('restaurants', 'vendors'), restaurantsRoutes);
router.use('/gst', adminProtect, can('financial'), gstRoutes);
router.use('/service-areas', adminProtect, can('settings', 'restaurants'), serviceAreaRoutes);
router.use('/vendor-support', adminProtect, can('vendors', 'users'), vendorSupportRoutes);
router.use('/vendor-settlements', adminProtect, can('financial'), vendorSettlementsRoutes);
router.use('/vendor-analytics', adminProtect, can('analytics', 'vendors'), vendorAnalyticsRoutes);
router.use('/reviews', adminProtect, can('restaurants', 'vendors'), reviewsRoutes);
router.use('/users', adminProtect, can('users'), usersRoutes);
router.use('/riders', adminProtect, can('riders'), ridersRoutes);
router.use('/payouts', adminProtect, can('financial'), payoutsRoutes);
router.use('/payments', adminProtect, can('financial'), paymentsRoutes);
router.use('/notifications', adminProtect, can('notifications', 'marketing'), notificationsRoutes);
router.use('/menu-items', adminProtect, can('restaurants', 'vendors'), menuRoutes);
router.use('/settings', adminProtect, can('settings'), settingsRoutes);
router.use('/marketing', adminProtect, can('marketing'), marketingRoutes);
router.use('/campaigns', adminProtect, can('marketing'), campaignRoutes);
router.use('/coupons', adminProtect, can('marketing'), couponRoutes);
router.use('/incentives', adminProtect, can('riders', 'marketing'), adminIncentivesRoutes);

router.use('/rbac', adminProtect, rbacRoutes);

router.use('/reports', adminProtect, can('reports'), reportsRoutes);
router.use('/invoices', adminProtect, can('financial'), invoiceRoutes);
router.use('/advanced-reports', adminProtect, can('reports'), reportRoutes);
router.use('/user-support', adminProtect, can('users'), userSupportRoutes);
// analyticsRoutes first (revenue, orders, etc.) - before advancedAnalyticsRoutes
router.use('/analytics', adminProtect, can('analytics'), analyticsRoutes);
router.use('/analytics', adminProtect, can('analytics'), advancedAnalyticsRoutes);
router.use('/organizations', adminProtect, can('settings'), organizationRoutes);
router.use('/backups', adminProtect, can('backups'), backupRoutes);
router.use('/emails', adminProtect, can('notifications'), emailRoutes);
router.use('/files', adminProtect, fileUploadRoutes);
router.use('/cache', adminProtect, can('settings'), cacheRoutes);
router.use('/refunds', adminProtect, can('orders', 'financial'), refundRoutes);
router.use('/disputes', adminProtect, can('orders'), disputeRoutes);
router.use('/tasks', adminProtect, can('dashboard'), tasksRoutes);
router.use('/search', adminProtect, can('dashboard'), globalSearchRoutes);
router.use('/delivery-boys', adminProtect, can('riders'), deliveryBoysRoutes);
router.use('/riders/tracking', adminProtect, can('riders'), ridersTrackingRoutes);
router.use('/rider-withdrawals', adminProtect, can('financial'), riderWithdrawalsRoutes);
router.use('/vendor-withdrawals', adminProtect, can('financial'), vendorWithdrawalsRoutes);
router.use('/bulk-operations', adminProtect, can('settings'), bulkOperationsRoutes);
router.use('/advanced-reporting', adminProtect, can('reports'), advancedReportingRoutes);

// Catch-all for unmatched admin routes - prevents breaking on unknown paths
router.use((req, res) => {
  res.status(404).json({
    status: 'error',
    message: 'Admin route not found',
    path: req.originalUrl || req.path,
    hint: 'Check the API documentation for available admin endpoints.',
  });
});

export default router;
