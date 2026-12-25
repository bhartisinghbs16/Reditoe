/**
 * Enhanced Admin Authentication Middleware
 * Supports both legacy admin users and RBAC users
 * Handles authentication, role verification, and permission setting
 */

import jwt from 'jsonwebtoken';
import User from '../models/User.js';
import Role from '../models/Role.js';
import { permissionsForRole } from './rbac.js';

const JWT_SECRET = process.env.JWT_SECRET;
const JWT_SECRET_FINAL = JWT_SECRET || 'DEV-ONLY-INSECURE-SECRET-DO-NOT-USE-IN-PRODUCTION';

/**
 * Enhanced admin protection with RBAC support
 * Works with both legacy admin (role: 'admin') and RBAC users (role object)
 */
export const adminProtect = async (req, res, next) => {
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

    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET_FINAL);
    } catch (jwtError) {
      if (process.env.NODE_ENV === 'development') {
        console.error('[AUTH] JWT verification failed:', jwtError.message);
      }
      return res.status(401).json({
        status: 'error',
        message: 'Invalid or expired token. Please log in again.',
      });
    }


    /**
     * A half-finished sign-in is not a session.
     *
     * The tokens handed out after the password step carry a `use` claim
     * ('2fa-challenge' or '2fa-setup') and are only good for finishing the
     * sign-in. Without this check it verifies like any other token and
     * opens the console on the password alone, which is the exact thing the
     * second step exists to prevent.
     */
    if (decoded?.use) {
      return res.status(401).json({
        status: 'error',
        message: 'Finish signing in with your authenticator code.',
      });
    }
    // Not populated: a role id whose role was deleted must be told apart from
    // "no role at all", and populate turns both into null.
    const currentUser = await User.findById(decoded.id);
    if (!currentUser) {
      if (process.env.NODE_ENV === 'development') {
        console.error('[AUTH] User not found for ID:', decoded.id);
      }
      return res.status(401).json({
        status: 'error',
        message: 'The user belonging to this token does not exist.',
      });
    }

    // Deactivated in Users & Roles: sessions already open stop as well.
    if (currentUser.isBlocked) {
      return res.status(401).json({
        status: 'error',
        message: 'This account has been deactivated. Please contact the administrator.',
      });
    }

    req.user = currentUser;

    /*
     * Every account made from "Users & Roles" is saved with role 'admin' AND
     * the role it was given. The role is what counts: 'admin' alone meant full
     * access, and a role that had been deleted fell through to it too.
     */
    if (currentUser.rbacRole) {
      const role = await Role.findById(currentUser.rbacRole).lean();
      if (!role) {
        return res.status(403).json({
          status: 'error',
          message: 'Your admin role no longer exists. Please contact the administrator.',
        });
      }
      if (role.isActive === false) {
        return res.status(403).json({
          status: 'error',
          message: 'Your role has been deactivated. Please contact the administrator.',
        });
      }
      req.userPermissions = permissionsForRole(role);
      req.userRole = role;
    } else if (currentUser.role === 'admin') {
      // The owner account(s), made before roles existed.
      req.userPermissions = ['*'];
      req.userRole = { name: 'admin', displayName: 'Administrator', level: 1 };
    } else {
      return res.status(403).json({
        status: 'error',
        message: 'Invalid user role. Please contact administrator.',
      });
    }

    next();
  } catch (error) {
    if (process.env.NODE_ENV === 'development') {
      console.error('[AUTH] Unexpected error:', error.message);
    }
    return res.status(401).json({
      status: 'error',
      message: 'Authentication error. Please try again.',
    });
  }
};
