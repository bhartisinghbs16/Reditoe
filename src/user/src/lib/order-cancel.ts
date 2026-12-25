/** The statuses the server lets a customer cancel from. */
const CANCELLABLE = ["Payment Pending", "Waiting for Confirmation"];

/** An order nothing more will happen to. */
export const isFinished = (status: string) =>
  ["Delivered", "Cancelled", "Refunded"].includes(status);

/**
 * Whether to offer cancelling.
 *
 * The status decides, not `canCancel` alone: that came with the order list,
 * and the tracking feed can move the status on before the list is read again.
 * A "yes" left over from before the restaurant accepted must not count; the
 * server's "no" always does.
 */
export const canStillCancel = (status: string, serverSays?: boolean) =>
  CANCELLABLE.includes(status) && serverSays !== false;
