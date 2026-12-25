/**
 * RBAC Routes for Role-Based Access Control
 * Compatible with both legacy admin and RBAC authentication
 */
import express from 'express';
import {
  getRoles,
  createRole,
  updateRole,
  deleteRole,
  getAdminUsers,
  createAdminUser,
  updateAdminUser,
  getUserPermissions,
  getOrganizationsForDropdown,
} from '../../controllers/admin/adminRbacController.js';
import { resetAdminTwoFactor } from '../../controllers/admin/adminTwoFactorController.js';
import { adminProtect } from '../../middleware/adminAuth.js';
import { requireFullAccess } from '../../middleware/rbac.js';

const router = express.Router();

// Use adminProtect for legacy admin compatibility
// This allows existing admin users to access RBAC functionality
router.use(adminProtect);

// Current user permissions (for frontend access control) - any admin.
router.get('/permissions', getUserPermissions);

/*
 * Making roles and admin accounts is Super Admin work. It was open to every
 * admin, so any role could make itself - or a new account - a Super Admin.
 */
router.use(requireFullAccess);

router.get('/roles', getRoles);
router.post('/roles', createRole);
router.put('/roles/:id', updateRole);
router.delete('/roles/:id', deleteRole);

// Admin user management routes
router.get('/users', getAdminUsers);
router.get('/organizations', getOrganizationsForDropdown);
router.post('/users', createAdminUser);
router.put('/users/:id', updateAdminUser);
router.post('/users/:id/reset-2fa', resetAdminTwoFactor);


export default router;
