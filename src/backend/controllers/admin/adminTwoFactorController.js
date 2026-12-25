import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import * as otp from 'otplib';
import QRCode from 'qrcode';
import User from '../../models/User.js';
import { logActivity } from '../../middleware/activityLogger.js';
import { signToken } from '../../utils/jwt.js';

/**
 * Two-step sign-in for the admin console.
 *
 * The console can move money and read every customer's details, so a password
 * alone is thin protection - especially one that has been sent over a chat
 * app. This adds a code from an authenticator on the admin's phone.
 *
 * Every admin needs it. One who has not set it up yet is walked through it the
 * next time they sign in, before the console opens.
 *
 * Standard TOTP, so Microsoft Authenticator, Google Authenticator, Authy and
 * 1Password all work. Nothing here is tied to a particular app.
 */

const ISSUER = 'Reditoe Admin';

/** How long the half-finished login is good for between password and code. */
const CHALLENGE_TTL = '5m';

/** Longer for a first set-up: an authenticator app may have to be installed. */
const SETUP_TTL = '20m';

/**
 * A token that proves the password step was passed and nothing else.
 *
 * Deliberately not a session token: if it leaked it would let somebody finish
 * a sign-in they had already started, not skip straight into the console. The
 * `use` claim is what stops it being presented as an ordinary session.
 */
const signStep = (userId, use, expiresIn) =>
  jwt.sign({ id: String(userId), use }, process.env.JWT_SECRET, { expiresIn });

/** For an admin who has two-step sign-in: exchanged for a session with a code. */
const signChallenge = (userId) => signStep(userId, '2fa-challenge', CHALLENGE_TTL);

/** For an admin who has not set it up: good for setting it up, nothing else. */
const signSetupChallenge = (userId) => signStep(userId, '2fa-setup', SETUP_TTL);

const readStep = (token, use) => {
  const claims = jwt.verify(String(token || ''), process.env.JWT_SECRET);
  if (claims.use !== use) throw new Error('Not the right sign-in step');
  return claims.id;
};

const stepExpired = (res) =>
  res.status(401).json({
    status: 'error',
    code: 'CHALLENGE_EXPIRED',
    message: 'That took too long. Please enter your password again.',
  });

/**
 * Whether a code from the authenticator is right.
 *
 * Only six digits are offered to otplib, which throws on anything else rather
 * than returning false. One 30-second step either side is accepted, because a
 * phone's clock is rarely exact and a code can roll over while it is typed.
 */
const codeIsRight = async (token, secret) => {
  const digits = String(token || '').replace(/\D/g, '');
  if (digits.length !== 6 || !secret) return false;
  const check = await otp.verify({ token: digits, secret, epochTolerance: 30 }).catch(() => null);
  return Boolean(check?.valid);
};

/** Makes a secret, keeps it as pending, and returns what the screen shows. */
const beginEnrolment = async (user) => {
  const secret = await otp.generateSecret();
  const uri = await otp.generateURI({ secret, label: user.email, issuer: ISSUER });
  const qr = await QRCode.toDataURL(String(uri), { margin: 1, width: 260 });

  user.twoFactor.pending = secret;
  await user.save({ validateBeforeSave: false });

  // The secret is shown so it can be typed in where a camera will not focus.
  return { qr, secret };
};

/** Switches it on with the pending secret. Returns the only readable recovery codes. */
const finishEnrolment = async (user) => {
  const codes = makeRecoveryCodes();
  user.twoFactor.secret = user.twoFactor.pending;
  user.twoFactor.pending = undefined;
  user.twoFactor.enabled = true;
  user.twoFactor.enrolledAt = new Date();
  user.twoFactor.recoveryCodes = await Promise.all(
    codes.map(async (code) => ({ hash: await bcrypt.hash(code, 10), usedAt: null }))
  );
  await user.save({ validateBeforeSave: false });
  return codes;
};

const NOT_RIGHT = 'That code is not right. Check the app and try the next one.';
const NOTHING_PENDING = 'Start setup again - there is nothing waiting to be confirmed.';

const publicUser = (user) => ({
  id: user._id,
  name: user.name,
  email: user.email,
  phone: user.phone,
  role: user.role,
});

/** Ten codes, each usable once, in a shape that survives being written down. */
const makeRecoveryCodes = () =>
  Array.from({ length: 10 }, () => {
    const raw = crypto.randomBytes(5).toString('hex').toUpperCase();
    return `${raw.slice(0, 5)}-${raw.slice(5)}`;
  });

/**
 * POST /admin/auth/2fa/setup  { password? }
 *
 * From inside the console. Produces a secret and its QR code, stored as
 * *pending*. Nothing changes here - the admin has to prove they can read a
 * code from it first, or a mis-scanned QR would lock them out.
 *
 * Where it is already on, this is a move to a new phone. The old phone keeps
 * working until the new one is proved, and the password is asked for again:
 * an unlocked laptop should not be enough to swap the second step.
 */
export const startTwoFactorSetup = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('+password +twoFactor.pending');
    if (!user) return res.status(404).json({ status: 'error', message: 'Admin not found' });

    if (user.twoFactor?.enabled) {
      const { password } = req.body || {};
      if (!password || !(await user.comparePassword(password))) {
        return res.status(400).json({ status: 'error', message: 'That password is not right.' });
      }
    }

    return res.status(200).json({ status: 'success', data: await beginEnrolment(user) });
  } catch (error) {
    console.error('[2fa] setup failed:', error?.message || error);
    return res.status(500).json({ status: 'error', message: 'Could not start setup.' });
  }
};

/**
 * POST /admin/auth/2fa/enable  { token }
 *
 * Proves the authenticator is working, switches it on, and returns the
 * recovery codes once and only once.
 */
export const enableTwoFactor = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select(
      '+twoFactor.secret +twoFactor.pending +twoFactor.recoveryCodes'
    );
    if (!user) return res.status(404).json({ status: 'error', message: 'Admin not found' });

    if (!user.twoFactor?.pending) {
      return res.status(409).json({ status: 'error', message: NOTHING_PENDING });
    }
    if (!(await codeIsRight(req.body?.token, user.twoFactor.pending))) {
      return res.status(400).json({ status: 'error', message: NOT_RIGHT });
    }

    return res.status(200).json({
      status: 'success',
      message: 'Two-step sign-in is on.',
      data: { recoveryCodes: await finishEnrolment(user) },
    });
  } catch (error) {
    console.error('[2fa] enable failed:', error?.message || error);
    return res.status(500).json({ status: 'error', message: 'Could not switch it on.' });
  }
};

/**
 * The admin a set-up step belongs to, or null.
 *
 * Refused once two-step sign-in is on: a set-up token must never be a way to
 * replace the phone of somebody who already has one.
 */
const adminSettingUp = async (challenge) => {
  const user = await User.findById(readStep(challenge, '2fa-setup')).select(
    '+twoFactor.secret +twoFactor.pending +twoFactor.recoveryCodes'
  );
  if (!user || user.role !== 'admin' || user.isBlocked || user.twoFactor?.enabled) return null;
  return user;
};

/**
 * POST /admin/auth/2fa/first-setup  { challenge }
 *
 * The first set-up, during sign-in: the password was right and there is no
 * session yet.
 */
export const startFirstSetup = async (req, res) => {
  let user;
  try {
    user = await adminSettingUp(req.body?.challenge);
  } catch {
    return stepExpired(res);
  }
  if (!user) return stepExpired(res);

  try {
    return res.status(200).json({ status: 'success', data: await beginEnrolment(user) });
  } catch (error) {
    console.error('[2fa] first setup failed:', error?.message || error);
    return res.status(500).json({ status: 'error', message: 'Could not start setup.' });
  }
};

/**
 * POST /admin/auth/2fa/first-setup/confirm  { challenge, token }
 *
 * Switches it on and finishes the sign-in: recovery codes and a session.
 */
export const confirmFirstSetup = async (req, res) => {
  let user;
  try {
    user = await adminSettingUp(req.body?.challenge);
  } catch {
    return stepExpired(res);
  }
  if (!user) return stepExpired(res);

  try {
    if (!user.twoFactor?.pending) {
      return res.status(409).json({ status: 'error', message: NOTHING_PENDING });
    }
    if (!(await codeIsRight(req.body?.token, user.twoFactor.pending))) {
      return res.status(400).json({ status: 'error', message: NOT_RIGHT });
    }

    const recoveryCodes = await finishEnrolment(user);
    void logActivity({
      userId: user._id,
      actionType: 'admin_login',
      description: 'Set up two-step sign-in and signed in',
      req,
    });
    return res.status(200).json({
      status: 'success',
      token: signToken(user._id),
      data: { user: publicUser(user), recoveryCodes },
    });
  } catch (error) {
    console.error('[2fa] first setup confirm failed:', error?.message || error);
    return res.status(500).json({ status: 'error', message: 'Could not switch it on.' });
  }
};

/**
 * POST /admin/auth/2fa/verify  { challenge, token }
 *
 * The second half of signing in. Accepts either a code from the app or one of
 * the recovery codes, and returns the session token the console has been
 * waiting for.
 */
export const verifyTwoFactor = async (req, res) => {
  try {
    const { challenge, token } = req.body;
    if (!challenge || !token) {
      return res.status(400).json({ status: 'error', message: 'Enter the 6-digit code.' });
    }

    let userId;
    try {
      userId = readStep(challenge, '2fa-challenge');
    } catch {
      return stepExpired(res);
    }

    const user = await User.findById(userId).select(
      '+twoFactor.secret +twoFactor.recoveryCodes'
    );
    if (!user || user.role !== 'admin' || user.isBlocked || !user.twoFactor?.enabled) {
      return res.status(401).json({ status: 'error', message: 'Could not sign you in.' });
    }

    const entered = String(token).trim().toUpperCase();

    let ok = await codeIsRight(entered, user.twoFactor.secret);

    /**
     * A recovery code is spent the moment it works. Marked used rather than
     * deleted so the count on screen still reflects how many were issued.
     */
    if (!ok) {
      for (const entry of user.twoFactor.recoveryCodes) {
        if (entry.usedAt) continue;
        if (await bcrypt.compare(entered, entry.hash)) {
          entry.usedAt = new Date();
          ok = true;
          break;
        }
      }
      if (ok) await user.save({ validateBeforeSave: false });
    }

    if (!ok) {
      return res.status(401).json({
        status: 'error',
        message: 'That code is not right. Codes change every 30 seconds - try the next one.',
      });
    }

    void logActivity({
      userId: user._id,
      actionType: 'admin_login',
      description: 'Signed in with two-step sign-in',
      req,
    });
    const remaining = user.twoFactor.recoveryCodes.filter((c) => !c.usedAt).length;

    return res.status(200).json({
      status: 'success',
      token: signToken(user._id),
      data: {
        user: publicUser(user),
        recoveryCodesRemaining: remaining,
      },
    });
  } catch (error) {
    console.error('[2fa] verify failed:', error?.message || error);
    return res.status(500).json({ status: 'error', message: 'Could not sign you in.' });
  }
};

/**
 * POST /admin/rbac/users/:id/reset-2fa   (Super Admin only)
 *
 * For somebody who has lost both their phone and their recovery codes. Clears
 * their second step, so their next sign-in sets up a new phone. Not for
 * yourself: that is Profile, which asks for your password.
 */
export const resetAdminTwoFactor = async (req, res) => {
  try {
    const { id } = req.params;
    if (String(req.user._id) === String(id)) {
      return res.status(400).json({
        status: 'error',
        message: 'To move your own sign-in to a new phone, use Profile.',
      });
    }

    const user = await User.findOneAndUpdate(
      { _id: id, $or: [{ role: 'admin' }, { rbacRole: { $exists: true, $ne: null } }] },
      {
        $set: { 'twoFactor.enabled': false, 'twoFactor.enrolledAt': null, 'twoFactor.recoveryCodes': [] },
        $unset: { 'twoFactor.secret': '', 'twoFactor.pending': '' },
      },
      { new: true }
    );
    if (!user) return res.status(404).json({ status: 'error', message: 'Admin not found' });

    return res.status(200).json({
      status: 'success',
      message: 'They will set up a new phone at their next sign-in.',
    });
  } catch (error) {
    console.error('[2fa] reset failed:', error?.message || error);
    return res.status(500).json({ status: 'error', message: 'Could not reset it.' });
  }
};

/** GET /admin/auth/2fa - whether it is on, for the settings screen. */
export const twoFactorStatus = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('+twoFactor.recoveryCodes');
    return res.status(200).json({
      status: 'success',
      data: {
        enabled: Boolean(user?.twoFactor?.enabled),
        enrolledAt: user?.twoFactor?.enrolledAt ?? null,
        recoveryCodesRemaining: (user?.twoFactor?.recoveryCodes ?? []).filter((c) => !c.usedAt)
          .length,
      },
    });
  } catch (error) {
    return res.status(500).json({ status: 'error', message: 'Could not read the setting.' });
  }
};

export { signChallenge, signSetupChallenge };
export default {
  startTwoFactorSetup,
  enableTwoFactor,
  startFirstSetup,
  confirmFirstSetup,
  verifyTwoFactor,
  resetAdminTwoFactor,
  twoFactorStatus,
};
