/**
 * Places one demo food order near a delivery partner, so the live server sends
 * them a real "New order request" (popup, sound, earning, restaurant name,
 * one-minute countdown, Accept / Reject).
 *
 *   node src/backend/scripts/seed-rider-demo-order.mjs --rider 9000002900            # dry run
 *   node src/backend/scripts/seed-rider-demo-order.mjs --rider 9000002900 --apply    # places it
 *   node src/backend/scripts/seed-rider-demo-order.mjs --rider 9000002900 --remove --apply   # deletes them again
 *
 * BEFORE --apply: open the Delivery Partner app, sign in, allow location and
 * switch Online. The server only offers orders to partners who are online, and
 * only within 5 km of the restaurant (1 km first, one more km each minute).
 *
 * The script writes only the order. The live server notices any new,
 * unassigned order within a few seconds and runs the normal dispatch on it -
 * nothing here imitates that, so what the phone shows is the real flow. The
 * script then watches the order for 30 seconds and reports whether the server
 * offered it to this partner.
 *
 * backend/.env POINTS AT THE LIVE DATABASE, so the default is a dry run. The
 * order is a real Cash-on-Delivery order on a real restaurant until removed;
 * it is tagged "rider-demo" in its notes so --remove finds only these.
 *
 * Flags
 *   --rider <mobile>       REQUIRED. The delivery partner.
 *   --restaurant <text>    Outlet id (RES-...) or part of a name. Default: the
 *                          restaurant nearest the partner's last position.
 *   --near-me              Use a hidden "Rider Demo Kitchen" (RES-RIDERDEMO),
 *                          created or moved to ~250 m from the partner's last
 *                          position. Customers never see it (not enabled,
 *                          closed). It has no owner, so no vendor app can move
 *                          the order to Ready - fine for testing the request,
 *                          Accept / Reject and the order details page.
 *   --customer <mobile>    Who placed it. Default: the restaurant's owner
 *                          (with --near-me: the partner's own account).
 *   --fee <rupees>         Delivery fee; the partner's earning is 90% of it.
 *                          Default 45 (shows as Rs 40.50).
 *   --apply                Write.
 *   --remove               Delete this script's demo orders that the partner
 *                          has not delivered, instead of adding one.
 */
import path from 'path';
import dns from 'dns';
import { fileURLToPath, pathToFileURL } from 'url';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
import User from '../models/User.js';
import Restaurant from '../models/Restaurant.js';
import FoodItem from '../models/FoodItem.js';
import Order from '../models/Order.js';
import { riderPoint, distanceKmBetween } from '../services/riderDispatchService.js';
import { pointOf } from '../services/riderStageService.js';
import { riderEarningFor } from '../services/riderEarningsService.js';

export const DEMO_TAG = 'rider-demo';
const MAX_KM = 5;

const phoneVariants = (digits) => [digits, `+91${digits}`, `91${digits}`];
const byPhone = (digits) => User.findOne({ phone: { $in: phoneVariants(digits) } });
const escapeRegex = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/*
 * --near-me: one demo pickup point that follows the partner. It is kept out of
 * the customer app (not enabled, closed), which only lists restaurants that are
 * approved AND enabled; dispatch only needs its map position.
 */
export const NEAR_ME_OUTLET = 'RES-RIDERDEMO';
const NEAR_ME_NAME = 'Rider Demo Kitchen';
const NEAR_ME_MENU = [
  { name: 'Paneer Butter Masala', price: 220, category: 'North Indian', foodType: 'veg', description: 'Demo dish.' },
  { name: 'Butter Naan', price: 40, category: 'North Indian', foodType: 'veg', description: 'Demo dish.' },
];

const placeNearMeKitchen = async (existing, point) => {
  const address = { street: 'Demo pickup point', city: '', state: '', zipCode: '', coordinates: point };
  let kitchen = existing;
  if (!kitchen) {
    kitchen = await Restaurant.create({
      name: NEAR_ME_NAME,
      outletId: NEAR_ME_OUTLET,
      description: 'Pickup point for delivery-partner tests. Hidden from customers.',
      categories: ['North Indian'],
      foodType: 'veg',
      address,
      status: 'approved',
      kycStatus: 'approved',
    });
    await FoodItem.create(NEAR_ME_MENU.map((dish) => ({ isAvailable: true, ...dish, restaurantId: kitchen._id })));
  }
  // After create: approving switches isEnabled on in a save hook, so hide it here.
  await Restaurant.updateOne({ _id: kitchen._id }, { $set: { address, isEnabled: false, isOpen: false } });
  return Restaurant.findById(kitchen._id);
};

/**
 * Plans and, with `apply`, places the order on an open connection (the test
 * uses an in-memory one). Returns { problems, warnings, actions, order, rider }.
 */
export async function seedRiderDemoOrder(
  { rider: riderPhone, restaurant: restaurantText, customer, fee = 45, remove = false, nearMe = false },
  { apply = false } = {}
) {
  const problems = [];
  const warnings = [];
  const actions = [];

  const rider = riderPhone ? await byPhone(riderPhone) : null;
  if (!rider) return { problems: [`no account with mobile ${riderPhone || '(none given)'}`], warnings, actions };
  if (rider.role !== 'rider') {
    return { problems: [`${riderPhone} is a ${rider.role} account, not a delivery partner`], warnings, actions };
  }

  if (remove) {
    const found = await Order.find({ notes: DEMO_TAG, status: { $ne: 'Delivered' } }).select('_id orderNumber status');
    actions.push(`delete ${found.length} undelivered demo order(s)`);
    if (apply && found.length) await Order.deleteMany({ _id: { $in: found.map((o) => o._id) } });
    return { problems, warnings, actions, rider };
  }

  if (rider.isBlocked) problems.push('the partner account is blocked');
  if (rider.status && rider.status !== 'active') problems.push(`the partner account status is "${rider.status}", not active`);
  if (!rider.isOnline) problems.push('the partner is OFFLINE - open the Delivery Partner app and switch Online first');
  const at = riderPoint(rider);
  if (!at) problems.push('the partner has never sent a location - allow location in the app and stay Online for a minute');

  // Pick the restaurant.
  let restaurant = null;
  let distanceKm = null;
  if (nearMe) {
    // Write nothing while the partner cannot receive it anyway.
    if (problems.length) return { problems, warnings, actions, rider };
    const point = { latitude: at.latitude + 0.002, longitude: at.longitude + 0.001 };
    restaurant = await Restaurant.findOne({ outletId: NEAR_ME_OUTLET });
    actions.push(
      `${restaurant ? 'move' : 'create'} the hidden "${NEAR_ME_NAME}" (${NEAR_ME_OUTLET}) to ` +
        `${point.latitude.toFixed(5)}, ${point.longitude.toFixed(5)} (~250 m from the partner); customers never see it`
    );
    if (!apply) {
      // Nothing written: plan the order against where it would be.
      restaurant = restaurant || new Restaurant({ name: NEAR_ME_NAME, outletId: NEAR_ME_OUTLET });
      restaurant.address = { street: 'Demo pickup point', city: '', state: '', zipCode: '', coordinates: point };
    } else {
      restaurant = await placeNearMeKitchen(restaurant, point);
    }
  } else if (restaurantText) {
    restaurant = await Restaurant.findOne({
      $or: [{ outletId: restaurantText.toUpperCase() }, { name: new RegExp(escapeRegex(restaurantText), 'i') }],
    });
    if (!restaurant) problems.push(`no restaurant matches "${restaurantText}"`);
  } else if (at) {
    const all = await Restaurant.find({ 'address.coordinates.latitude': { $ne: null } }).select('name outletId owner address');
    const ranked = all
      .map((r) => ({ r, centre: pointOf(r.address?.coordinates) }))
      .filter(({ centre }) => centre)
      .map(({ r, centre }) => ({ r, km: distanceKmBetween(centre, at) }))
      .sort((a, b) => a.km - b.km);
    restaurant = ranked[0]?.r || null;
    if (!restaurant) problems.push('no restaurant in the database has a map location');
  }
  if (problems.length) return { problems, warnings, actions, rider };

  const centre = pointOf(restaurant.address?.coordinates);
  if (!centre) return { problems: [`${restaurant.name} has no map location, so it cannot be dispatched`], warnings, actions, rider };
  if (at) {
    distanceKm = distanceKmBetween(centre, at);
    if (distanceKm > MAX_KM) {
      problems.push(
        `${restaurant.name} is ${distanceKm.toFixed(1)} km from the partner's last position - the server only offers within ${MAX_KM} km. ` +
          'Be near a restaurant, or seed one near you (seed-test-restaurant.mjs).'
      );
    }
  }

  let buyer = customer ? await byPhone(customer) : restaurant.owner ? await User.findById(restaurant.owner) : null;
  if (!buyer && !customer && nearMe) {
    buyer = rider;
    warnings.push('no --customer given: the order is placed in the partner\'s own name');
  }
  if (!buyer) problems.push(customer ? `no account with mobile ${customer}` : `${restaurant.name} has no owner - pass --customer <mobile>`);

  const dishes = restaurant.isNew
    ? NEAR_ME_MENU.map((dish) => ({ ...dish, _id: new mongoose.Types.ObjectId() }))
    : await FoodItem.find({ restaurantId: restaurant._id }).limit(2);
  if (!dishes.length) problems.push(`${restaurant.name} has no menu items to put on the order`);
  if (problems.length) return { problems, warnings, actions, rider };

  const items = dishes.map((d, i) => ({
    foodItemId: d._id,
    name: d.name,
    quantity: i === 0 ? 2 : 1,
    price: Number(d.price) || 100,
  }));
  const subtotal = items.reduce((sum, it) => sum + it.price * it.quantity, 0);
  const deliveryFee = Number(fee) || 45;
  const packagingFee = 10;
  const platformFee = 8;
  const a = restaurant.address || {};
  const now = new Date();
  const order = {
    userId: buyer._id,
    restaurantId: restaurant._id,
    items,
    subtotal,
    tax: 0,
    platformFee,
    deliveryFee,
    packagingFee,
    discount: 0,
    total: subtotal + packagingFee + platformFee + deliveryFee,
    paymentMethod: 'cod',
    paymentStatus: 'pending',
    status: 'Order Confirmed',
    deliveryAddress: {
      street: 'Demo drop, 1.2 km from the restaurant',
      city: a.city || '',
      state: a.state || '',
      zipCode: a.zipCode || '',
      // About 1.2 km north-east of the restaurant, so there is a route to show.
      coordinates: { latitude: centre.latitude + 0.0085, longitude: centre.longitude + 0.0085 },
    },
    notes: DEMO_TAG,
    timeline: [
      { status: 'Waiting for Confirmation', message: 'Order placed', timestamp: now },
      { status: 'Order Confirmed', message: 'Restaurant confirmed the order', timestamp: now },
    ],
  };

  const earning = riderEarningFor(order);
  actions.push(
    `place a COD order at ${restaurant.name} (${restaurant.outletId || restaurant._id}` +
      `${distanceKm != null ? `, ${distanceKm.toFixed(1)} km from the partner` : ''}): ` +
      `${items.map((it) => `${it.quantity} x ${it.name}`).join(', ')}; total Rs ${order.total}; partner earning Rs ${earning}`
  );
  if (!apply) return { problems, warnings, actions, order, rider };

  const created = await Order.create(order);
  return { problems, warnings, actions, order: created, rider };
}

/** Waits for the live server to pick the order up and offer it. */
const watchDispatch = async (orderId, riderId, seconds = 30) => {
  for (let waited = 0; waited < seconds; waited += 3) {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const order = await Order.findById(orderId).select('radiusDispatch dispatchRadiusKmUsed riderId dispatchFailureReason').lean();
    if (!order) return 'the order is gone';
    if (order.riderId) return `taken by ${String(order.riderId) === String(riderId) ? 'this partner' : 'another partner'}`;
    const offered = (order.radiusDispatch?.offeredTo || []).map(String).includes(String(riderId));
    if (offered) return `OFFERED to this partner (round ${order.radiusDispatch.round}, ${order.dispatchRadiusKmUsed} km) - check the phone`;
    if (order.radiusDispatch?.state === 'running') {
      process.stdout.write(`  round ${order.radiusDispatch.round} (${order.dispatchRadiusKmUsed} km): not this partner yet\n`);
    }
  }
  return 'not offered to this partner within 30 s - it keeps widening for up to 5 min; if nothing arrives, check the partner is Online and near the restaurant';
};

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  dotenv.config({ path: path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '.env') });

  const args = process.argv.slice(2);
  const apply = args.includes('--apply');
  const remove = args.includes('--remove');
  const flag = (key) => {
    const at = args.indexOf(`--${key}`);
    return at >= 0 && args[at + 1] && !args[at + 1].startsWith('--') ? args[at + 1].trim() : undefined;
  };
  const tenDigits = (value) => (value ? String(value).replace(/\D/g, '').slice(-10) : undefined);

  if (!process.env.MONGODB_URI || !flag('rider')) {
    console.error('Usage: node src/backend/scripts/seed-rider-demo-order.mjs --rider <mobile> [--restaurant <RES-... or name>] [--near-me] [--customer <mobile>] [--fee 45] [--apply] [--remove]');
    process.exit(1);
  }
  const host = process.env.MONGODB_URI.replace(/^[^@]*@/, '').split(/[/?]/)[0];
  console.log(`${apply ? 'APPLYING' : 'Dry run'} against ${host}\n`);

  // Node on Windows often cannot make the SRV lookup a mongodb+srv:// address
  // needs through the router's DNS (querySrv ECONNREFUSED). Retry via public DNS.
  try {
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
  } catch (error) {
    if (!/querySrv|ENOTFOUND|ECONNREFUSED/.test(String(error?.message))) throw error;
    console.log('Local DNS could not resolve the database address - retrying via 8.8.8.8 / 1.1.1.1');
    dns.setServers(['8.8.8.8', '1.1.1.1']);
    await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 15000 });
  }

  try {
    const result = await seedRiderDemoOrder(
      {
        rider: tenDigits(flag('rider')),
        restaurant: flag('restaurant'),
        customer: tenDigits(flag('customer')),
        fee: flag('fee'),
        remove,
        nearMe: args.includes('--near-me'),
      },
      { apply }
    );
    for (const problem of result.problems) console.error(`PROBLEM  ${problem}`);
    for (const warning of result.warnings) console.log(`NOTE     ${warning}`);
    for (const action of result.actions) console.log(`${apply ? 'DONE   ' : 'would  '} ${action}`);

    if (result.problems.length) process.exitCode = 1;
    else if (!apply) console.log('\n(dry run - add --apply to place it)');
    else if (!remove && result.order?._id) {
      console.log(`\nOrder ${result.order.orderNumber || result.order._id} placed. Waiting for the server to offer it...`);
      console.log(await watchDispatch(result.order._id, result.rider._id));
      console.log('\nRemove leftovers later with --remove --apply.');
    }
  } finally {
    await mongoose.disconnect();
  }
}
