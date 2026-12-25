/**
 * The switches on the admin's Settings page that decide what customers and
 * partners can do right now. Every default is how the platform behaves with
 * nothing set, so an install that has never opened the page is unchanged.
 */
import Settings from '../models/Settings.js';

const DEFAULTS = {
  ordersEnabled: true,
  minimumOrderValue: 0,
  codEnabled: true,
  onlinePaymentsEnabled: true,
  vendorSignupEnabled: true,
  riderSignupEnabled: true,
};

export const platformControls = async () => {
  const saved = (await Settings.findOne().select('platformControls').lean())?.platformControls || {};
  return { ...DEFAULTS, ...saved };
};

/**
 * Why an order may not be placed right now, or null. Checked before the order
 * is written, and for an online order that is also before any money moves.
 */
export const orderRefusal = async ({ subtotal, paymentMethod }) => {
  const controls = await platformControls();
  if (!controls.ordersEnabled) {
    return {
      statusCode: 503,
      code: 'orders_paused',
      message: 'Reditoe is not taking new orders right now. Please try again in a while.',
    };
  }
  const minimum = Number(controls.minimumOrderValue) || 0;
  if (minimum > 0 && Number(subtotal) < minimum) {
    return {
      statusCode: 400,
      code: 'below_minimum_order',
      message: `The smallest order is ₹${minimum}. Add a little more to continue.`,
    };
  }
  if (paymentMethod === 'cod' && !controls.codEnabled) {
    return {
      statusCode: 403,
      code: 'cod_not_allowed',
      message: 'Cash on delivery is switched off right now. Please pay online.',
    };
  }
  if (['razorpay', 'cashfree'].includes(paymentMethod) && !controls.onlinePaymentsEnabled) {
    return {
      statusCode: 403,
      code: 'online_payment_off',
      message: 'Online payment is switched off right now. Please choose another way to pay.',
    };
  }
  return null;
};

const CLOSED = {
  vendor: ['vendorSignupEnabled', 'New restaurant registrations are closed right now. Please try again later.'],
  rider: ['riderSignupEnabled', 'New delivery partner registrations are closed right now. Please try again later.'],
};

/** Stops a self-registration while the admin has that kind switched off. */
export const signupOpen = (kind) => async (_req, res, next) => {
  try {
    const [key, message] = CLOSED[kind];
    if ((await platformControls())[key]) return next();
    return res.status(403).json({ status: 'error', success: false, code: 'signup_closed', message });
  } catch (error) {
    // A settings read that failed must not keep people from signing up.
    return next();
  }
};
