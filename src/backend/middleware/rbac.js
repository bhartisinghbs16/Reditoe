/**
 * Role-Based Access Control (RBAC) Middleware
 * Additive only - works alongside existing adminAuth.js
 */
import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import Role from '../models/Role.js';

/**
 * What a role lets its holder do, as "resource:action" strings.
 * The Super Admin role is full access ('*'), the same as the owner account,
 * so checks that name a role (requireRole) and ones that name a permission
 * agree about it.
 */
export const permissionsForRole = (role) => {
  if (!role) return [];
  if (role.name === 'super_admin') return ['*'];
  const out = [];
  for (const perm of role.permissions || []) {
    for (const action of perm.actions || []) out.push(`${perm.resource}:${action}`);
  }
  return out;
};

/**
 * A refusal for lack of permission. The code lets the admin console tell it
 * apart from an expired session: this one shows "no access", not the login.
 */
const noPermission = (res, message) =>
  res.status(403).json({ status: 'error', code: 'NO_PERMISSION', message });

const holds = (held, resource, action) =>
  held.includes('*') ||
  held.includes(`${resource}:manage`) ||
  held.includes(`${resource}:${action}`);

/**
 * Guards a whole admin section. Reading needs `read`; POST needs `create`
 * or `update` (POST is also used for actions on an existing record); PUT and
 * PATCH need `update`; DELETE needs `delete`. `manage` covers all four.
 * With more than one resource, any one of them is enough.
 *
 * Usage: router.use('/orders', adminProtect, requireSection('orders'), ordersRoutes)
 */
export const requireSection = (...resources) => (req, res, next) => {
  const held = req.userPermissions || [];
  const method = req.method.toUpperCase();
  const actions =
    method === 'GET' || method === 'HEAD' || method === 'OPTIONS'
      ? ['read']
      : method === 'POST'
        ? ['create', 'update']
        : method === 'DELETE'
          ? ['delete']
          : ['update'];
  const allowed = resources.some((resource) =>
    actions.some((action) => holds(held, resource, action))
  );
  if (allowed) return next();
  return noPermission(
    res,
    `Your role does not allow this. It needs ${resources.join(' or ')} access (${actions.join(' or ')}).`
  );
};

/** Only full-access admins: the owner account and Super Admin. */
export const requireFullAccess = (req, res, next) => {
  if ((req.userPermissions || []).includes('*')) return next();
  return noPermission(res, 'Only a Super Admin can do this.');
};

const JWT_SECRET = process.env.JWT_SECRET;
const JWT_SECRET_FINAL = JWT_SECRET || 'DEV-ONLY-INSECURE-SECRET-DO-NOT-USE-IN-PRODUCTION';

/**
 * Enhanced admin protection with RBAC support
 * Maintains backward compatibility with existing adminAuth.js
 */
export const rbacProtect = async (req, res, next) => {
  try {
    let token;

    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
      return res.status(401).json({
        status: 'error',
        message: 'Admin access requires login. Please log in to get access.',
      });
    }

    const decoded = jwt.verify(token, JWT_SECRET_FINAL);
    // A half-finished admin sign-in is not a session.
    if (decoded?.use) {
      return res.status(401).json({
        status: 'error',
        message: 'Finish signing in with your authenticator code.',
      });
    }
    const currentUser = await User.findById(decoded.id).populate({
      path: 'rbacRole',
      model: 'Role'
    });

    if (!currentUser) {
      return res.status(401).json({
        status: 'error',
        message: 'The user belonging to this token does not exist.',
      });
    }

    // The owner account (no role assigned) has full access. An account with a
    // role is held to that role below, even though it is also saved as 'admin'.
    if (currentUser.role === 'admin' && !currentUser.rbacRole) {
      req.user = currentUser;
      req.userPermissions = ['*']; // Full access for legacy admins
      return next();
    }

    // Check if user has RBAC role
    if (currentUser.rbacRole && currentUser.rbacRole.name && typeof currentUser.rbacRole === 'object') {
      if (!currentUser.rbacRole.isActive) {
        return res.status(403).json({
          status: 'error',
          message: 'Your role has been deactivated. Please contact administrator.',
        });
      }

      req.user = currentUser;
      req.userRole = currentUser.rbacRole;
      
      req.userPermissions = permissionsForRole(currentUser.rbacRole);
      
      return next();
    }

    return res.status(403).json({
      status: 'error',
      message: 'Access denied. Admin role required.',
    });
  } catch (error) {
    return res.status(401).json({
      status: 'error',
      message: 'Invalid or expired token. Please log in again.',
    });
  }
};

/**
 * Permission-based access control middleware
 * Usage: router.get('/users', rbacProtect, requirePermission('users:read'))
 */
export const requirePermission = (permission) => {
  return (req, res, next) => {
    // Super admin bypass
    if (req.userPermissions && req.userPermissions.includes('*')) {
      return next();
    }

    // Check specific permission (`manage` on the resource covers it)
    const held = req.userPermissions || [];
    if (!held.includes(permission) && !held.includes(`${permission.split(':')[0]}:manage`)) {
      return noPermission(res, `Access denied. Required permission: ${permission}`);
    }

    next();
  };
};

/**
 * Passes when the caller holds any one of the permissions, or `manage` on the
 * resource of any of them.
 *
 * The finance routes asked for `invoices:read`, but a role can only be granted
 * the resources in Role.js and `invoices` is not one of them, so no scoped
 * admin could ever open Invoices. Finance is granted as `financial`; the route
 * now names both and a role holding either gets in.
 * Usage: router.get('/', requireAnyPermission('invoices:read', 'financial:read'), handler)
 */
export const requireAnyPermission = (...permissions) => {
  return (req, res, next) => {
    const held = req.userPermissions || [];
    if (held.includes('*')) return next();

    const allowed = permissions.some(
      (permission) =>
        held.includes(permission) ||
        held.includes(`${permission.split(':')[0]}:manage`)
    );
    if (!allowed) {
      return noPermission(res, `Access denied. Required permission: ${permissions.join(' or ')}`);
    }
    next();
  };
};

/**
 * Role-based access control middleware
 * Usage: router.get('/users', rbacProtect, requireRole(['super_admin', 'finance_admin']))
 */
export const requireRole = (roles) => {
  return (req, res, next) => {
    // Full access (owner account or Super Admin). This used to pass anyone
    // saved as 'admin' - which is every account made from Users & Roles.
    if ((req.userPermissions || []).includes('*')) {
      return next();
    }

    // RBAC role check
    if (!req.userRole || !roles.includes(req.userRole.name)) {
      return noPermission(res, `Access denied. Required role: ${roles.join(' or ')}`);
    }

    next();
  };
};

/**
 * Organization-based access control middleware
 * Usage: router.get('/users', rbacProtect, requireOrganizationAccess)
 */
export const requireOrganizationAccess = async (req, res, next) => {
  try {
    // Super admin can access all organizations
    if (req.userPermissions && req.userPermissions.includes('*')) {
      return next();
    }

    // Check if user has organizationId
    if (!req.user.organizationId) {
      return res.status(403).json({
        status: 'error',
        message: 'Access denied. No organization assigned.',
      });
    }

    // Add organization filter to query
    if (req.query && !req.query.organizationId) {
      req.query.organizationId = req.user.organizationId;
    }

    next();
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: 'Error checking organization access.',
    });
  }
};
