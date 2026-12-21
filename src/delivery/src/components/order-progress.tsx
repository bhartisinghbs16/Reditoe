import React from "react";
import { ProgressTrack } from "@/components/tracker";
import { time } from "@/lib/format";
import type { Order } from "@/lib/store";

/** The steps a rider records, each with the time they recorded it. */
const DONE: Record<Order["stage"], number> = {
  offered: -1,
  accepted: 0,
  picked_up: 1,
  at_customer: 2,
  delivered: 3,
  cancelled: -1,
};

export function OrderProgress({ order }: { order: Order }) {
  const at = (value?: string) => (value ? time(value) : undefined);
  return (
    <ProgressTrack
      current={DONE[order.stage]}
      steps={[
        { label: "Order Accepted", icon: "bag-handle", at: at(order.times.accepted) },
        { label: "Pickup Done", icon: "storefront", at: at(order.times.pickedUp) },
        { label: "On the Way", icon: "location", at: at(order.times.onTheWay) },
        { label: "Delivered", icon: "checkmark-circle", at: at(order.times.delivered) },
      ]}
    />
  );
}
