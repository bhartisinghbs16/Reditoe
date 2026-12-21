import type { Order } from "@/lib/types";

/**
 * The journey of an order as the console draws it, each step with the time it
 * actually happened.
 *
 * The kitchen's steps come from the timeline; the partner's come from what
 * they recorded in the Delivery app. "Ready" is the food waiting on the
 * counter, which used to be labelled as already picked up.
 */
export interface OrderStage {
  key: string;
  label: string;
  at: string | null;
  done: boolean;
  current: boolean;
}

export function orderStages(order: Order): OrderStage[] {
  const timeline = (status: string) =>
    order.timeline?.find((entry) => entry.status === status)?.timestamp ?? null;
  const partner = order.riderStages ?? {};

  const steps = [
    { key: "placed", label: "Order Placed", at: timeline("Waiting for Confirmation") ?? order.createdAt ?? null },
    { key: "confirmed", label: "Confirmed", at: timeline("Order Confirmed") },
    { key: "preparing", label: "Preparing", at: timeline("Processing") },
    { key: "ready", label: "Ready for Pickup", at: timeline("Ready") },
    { key: "accepted", label: "Accepted by Partner", at: partner.acceptedAt ?? null },
    { key: "picked", label: "Pickup Done", at: partner.pickedUpAt ?? null },
    { key: "way", label: "On the Way", at: partner.onTheWayAt ?? timeline("OnWay") },
    { key: "delivered", label: "Delivered", at: partner.deliveredAt ?? timeline("Delivered") },
  ];

  const finished = ["Delivered", "Cancelled"].includes(order.status ?? "");
  // A partner can accept while the food is still cooking, so accepting does
  // not count as the furthest point reached until the kitchen is done.
  const reached = steps.reduce((last, step, index) => {
    if (!step.at || (step.key === "accepted" && !steps[3].at)) return last;
    return index;
  }, -1);

  return steps.map((step, index) => {
    const current = index === reached && !finished;
    const passed = index <= reached && !current && (Boolean(step.at) || step.key !== "accepted");
    return { ...step, current, done: passed || (step.key === "accepted" && Boolean(step.at) && !current) };
  });
}
