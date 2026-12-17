/**
 * The two kinds of money in a customer's Reditoe wallet (client request,
 * 17 Dec 2026).
 *
 *   User added balance   - money the customer put in (and refunds paid back
 *                          to the wallet). Can pay up to 100% of an order.
 *   Admin added balance  - credit given by Reditoe: an admin's credit, or a
 *                          referral reward. Each credit carries the share of
 *                          an order it may pay, set when it was added.
 *
 * `wallet.balance` stays the whole amount, so everything that reads a balance
 * keeps working. Each admin credit is a lot in `wallet.adminCredits` with what
 * is left of it and its percentage; the user added balance is whatever of the
 * balance the lots do not account for.
 */

const paise = (rupees) => Math.round((Number(rupees) || 0) * 100);
const rupees = (p) => p / 100;
const round2 = (value) => rupees(paise(value));

/** Lots that still have money in them, oldest first. */
const openLots = (wallet) =>
  (wallet?.adminCredits ?? [])
    .filter((lot) => Number(lot.remaining) > 0)
    .sort((a, b) => new Date(a.createdAt || 0) - new Date(b.createdAt || 0));

/** What is left of all admin credits. */
export const adminBalanceOf = (wallet) =>
  round2(openLots(wallet).reduce((sum, lot) => sum + Number(lot.remaining || 0), 0));

/** The customer's own money: the balance the admin credits do not account for. */
export const userBalanceOf = (wallet) =>
  round2(Math.max(0, Number(wallet?.balance || 0) - adminBalanceOf(wallet)));

/**
 * Keeps the lots inside the balance. Anything that lowers the balance without
 * going through `planWalletUse` (an older code path, an admin removal) could
 * otherwise leave more admin credit on record than there is money; the newest
 * lots give way first.
 */
export const reconcileLots = (wallet) => {
  let excess = paise(adminBalanceOf(wallet)) - paise(wallet?.balance || 0);
  if (excess <= 0) return;
  const newestFirst = openLots(wallet).reverse();
  for (const lot of newestFirst) {
    if (excess <= 0) break;
    const take = Math.min(paise(lot.remaining), excess);
    lot.remaining = rupees(paise(lot.remaining) - take);
    excess -= take;
  }
};

/**
 * How the wallet can pay towards an order of `payable` rupees.
 *
 * Admin credit is used first, each lot up to its own share of the order, so
 * the customer's own money is kept for last. The customer's money then covers
 * up to the rest of the order. Money on hold comes out of the customer's own
 * money first, then out of the newest credits; a frozen wallet pays nothing.
 *
 * Returns the amounts and a per-lot plan for `applyWalletUse`.
 */
export const planWalletUse = (wallet, payable) => {
  const empty = { total: 0, fromAdmin: 0, fromUser: 0, lots: [], userBalance: 0, adminBalance: 0 };
  if (!wallet || wallet.isFrozen) return empty;

  const orderP = Math.max(0, paise(payable));
  let heldP = paise(wallet.heldAmount || 0);
  let userP = paise(userBalanceOf(wallet));

  const fromHeldUser = Math.min(userP, heldP);
  userP -= fromHeldUser;
  heldP -= fromHeldUser;

  // Whatever hold is left sits on the newest credits.
  const lots = openLots(wallet).map((lot) => ({ lot, availP: paise(lot.remaining) }));
  for (let i = lots.length - 1; i >= 0 && heldP > 0; i -= 1) {
    const take = Math.min(lots[i].availP, heldP);
    lots[i].availP -= take;
    heldP -= take;
  }

  let leftP = orderP;
  const plan = [];
  for (const { lot, availP } of lots) {
    if (leftP <= 0) break;
    const percent = Math.min(100, Math.max(0, Number(lot.usagePercent ?? 100)));
    const capP = Math.floor((orderP * percent) / 100);
    const useP = Math.min(availP, capP, leftP);
    if (useP > 0) {
      plan.push({ lotId: String(lot._id), amount: rupees(useP) });
      leftP -= useP;
    }
  }
  const fromAdminP = orderP - leftP;
  const fromUserP = Math.min(userP, leftP);

  // Whole rupees, as before - unless the wallet covers the whole order, when
  // it pays it to the paisa, so nothing is left for a gateway to collect.
  const usedP = fromAdminP + fromUserP;
  const coversAll = orderP > 0 && usedP >= orderP;
  const keptP = coversAll ? usedP : Math.floor(usedP / 100) * 100;
  let trimP = usedP - keptP;
  let userUseP = fromUserP;
  const userTrim = Math.min(userUseP, trimP);
  userUseP -= userTrim;
  trimP -= userTrim;
  for (let i = plan.length - 1; i >= 0 && trimP > 0; i -= 1) {
    const take = Math.min(paise(plan[i].amount), trimP);
    plan[i].amount = rupees(paise(plan[i].amount) - take);
    trimP -= take;
  }
  const lotsUsed = plan.filter((entry) => entry.amount > 0);
  const fromAdmin = rupees(lotsUsed.reduce((sum, entry) => sum + paise(entry.amount), 0));

  return {
    total: round2(fromAdmin + rupees(userUseP)),
    fromAdmin,
    fromUser: rupees(userUseP),
    lots: lotsUsed,
    userBalance: userBalanceOf(wallet),
    adminBalance: adminBalanceOf(wallet),
  };
};

/** Takes a planned amount out of the wallet document (saved by the caller). */
export const applyWalletUse = (wallet, plan) => {
  for (const entry of plan.lots) {
    const lot = (wallet.adminCredits ?? []).find((l) => String(l._id) === entry.lotId);
    if (lot) lot.remaining = rupees(Math.max(0, paise(lot.remaining) - paise(entry.amount)));
  }
  wallet.balance = rupees(Math.max(0, paise(wallet.balance) - paise(plan.total)));
  wallet.totalSpent = round2(Number(wallet.totalSpent || 0) + plan.total);
  wallet.lastTransactionAt = new Date();
  wallet.lastUpdated = new Date();
};

/**
 * Records a new admin credit on the wallet document (the caller has already
 * added `amount` to the balance and saves). `usagePercent` is the share of an
 * order this credit may pay, 1-100.
 */
export const addAdminLot = (wallet, { amount, usagePercent, comment = '', source = 'admin', by = '', byName = '' }) => {
  const percent = Math.round(Number(usagePercent));
  wallet.adminCredits = wallet.adminCredits ?? [];
  wallet.adminCredits.push({
    amount: round2(amount),
    remaining: round2(amount),
    usagePercent: Number.isFinite(percent) ? Math.min(100, Math.max(1, percent)) : 100,
    comment,
    source,
    addedBy: by,
    addedByName: byName,
    createdAt: new Date(),
  });
};

/**
 * Takes an admin removal out of the admin credits first, newest first, and
 * only then out of the customer's own money (the caller lowers the balance).
 */
export const removeFromLotsFirst = (wallet, amount) => {
  let leftP = paise(amount);
  for (const lot of openLots(wallet).reverse()) {
    if (leftP <= 0) break;
    const take = Math.min(paise(lot.remaining), leftP);
    lot.remaining = rupees(paise(lot.remaining) - take);
    leftP -= take;
  }
};

/**
 * Gives an order's wallet money back (saved by the caller): each admin credit
 * it used regains what it gave, and the rest returns as the customer's own
 * money. A credit the order used that no longer exists comes back as a new
 * credit at 100%, so nothing is lost.
 */
export const returnWalletUse = (wallet, breakdown, walletUsed) => {
  let adminBackP = 0;
  for (const entry of breakdown?.lots ?? []) {
    const amountP = paise(entry.amount);
    if (amountP <= 0) continue;
    const lot = (wallet.adminCredits ?? []).find((l) => String(l._id) === String(entry.lotId));
    if (lot) {
      lot.remaining = rupees(Math.min(paise(lot.amount), paise(lot.remaining) + amountP));
    } else {
      addAdminLot(wallet, { amount: rupees(amountP), usagePercent: 100, comment: 'Returned from a cancelled order' });
    }
    adminBackP += amountP;
  }
  const totalP = Math.max(paise(walletUsed), adminBackP);
  wallet.balance = rupees(paise(wallet.balance) + totalP);
  wallet.totalSpent = rupees(Math.max(0, paise(wallet.totalSpent || 0) - totalP));
  wallet.lastTransactionAt = new Date();
  wallet.lastUpdated = new Date();
  return rupees(totalP);
};

/** The two balances as the apps and the console show them. */
export const describeWallet = (wallet) => ({
  userBalance: userBalanceOf(wallet),
  adminBalance: adminBalanceOf(wallet),
  adminCredits: openLots(wallet).map((lot) => ({
    id: String(lot._id),
    amount: Number(lot.amount || 0),
    remaining: Number(lot.remaining || 0),
    usagePercent: Number(lot.usagePercent ?? 100),
    comment: lot.comment || '',
    source: lot.source || 'admin',
    createdAt: lot.createdAt,
  })),
});
