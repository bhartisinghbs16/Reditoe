"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { relativeTime } from "@/lib/format";
import type { OrderNeedingPartner } from "@/lib/types";

const toastId = (order: OrderNeedingPartner) => `needs-partner-${order.id}`;

/**
 * Pops up on whichever console page is open when no delivery partner within
 * 5 km accepted an order. It stays until it is dealt with, and goes by itself
 * once the order has a partner.
 */
export function NeedsPartnerToasts({ orders }: { orders: OrderNeedingPartner[] | undefined }) {
  const router = useRouter();
  const shown = React.useRef(new Map<string, string>());

  React.useEffect(() => {
    if (!orders) return;
    const open = new Set(orders.map((order) => order.id));
    for (const [id] of shown.current) {
      if (open.has(id)) continue;
      toast.dismiss(`needs-partner-${id}`);
      shown.current.delete(id);
    }
    for (const order of orders) {
      // The same order running out a second time is a new alert.
      if (shown.current.get(order.id) === order.failedAt) continue;
      shown.current.set(order.id, order.failedAt);
      toast.warning(`Order #${order.orderNumber} needs a delivery partner`, {
        id: toastId(order),
        description: `${order.restaurantName}: nobody within 5 km accepted it. Assign one manually.`,
        duration: Infinity,
        action: { label: "Assign", onClick: () => router.push(`/orders/${order.id}`) },
      });
    }
  }, [orders, router]);

  return null;
}

/** The same orders as a list, at the top of the Notifications page. */
export function NeedsPartnerList({ orders }: { orders: OrderNeedingPartner[] | undefined }) {
  if (!orders?.length) return null;
  return (
    <section
      aria-label="Orders that need a delivery partner"
      className="mt-6 rounded-xl border border-warning/40 bg-warning-muted p-4"
    >
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <TriangleAlert className="size-4" />
        {orders.length === 1
          ? "1 order needs a delivery partner"
          : `${orders.length} orders need a delivery partner`}
      </h2>
      <ul className="mt-2 divide-y divide-border">
        {orders.map((order) => (
          <li key={order.id} className="flex flex-wrap items-center gap-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">
                #{order.orderNumber} · {order.restaurantName}
              </p>
              <p className="text-xs text-muted-foreground">
                Nobody within 5 km accepted · {relativeTime(order.failedAt)}
              </p>
            </div>
            <Button asChild size="sm">
              <Link href={`/orders/${order.id}`}>Assign partner</Link>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
