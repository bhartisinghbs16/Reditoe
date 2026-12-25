"use client";

import * as React from "react";
import { Layers } from "lucide-react";
import { ResourceListPage } from "@/components/common/resource-page";
import { StatCard, StatGrid } from "@/components/common/stat-card";
import { IdentityCell } from "@/components/common/cells";
import { StatusBadge } from "@/components/common/status-badge";
import { FilterSelect, SearchField } from "@/components/common/filter-bar";
import type { Column } from "@/components/common/data-table";
import { useMenuItems, useRestaurants } from "@/lib/queries";
import { useListState } from "@/lib/use-list-state";
import { currency, number as formatNumber } from "@/lib/format";
import type { MenuItem } from "@/lib/types";

export default function CombosPage() {
  const list = useListState({ restaurantId: "", type: "combo" });
  const items = useMenuItems(list.params);
  const restaurants = useRestaurants({ page: 1, limit: 100 });

  const restaurantOptions = React.useMemo(
    () =>
      (restaurants.data?.items ?? []).map((restaurant) => ({
        value: restaurant._id,
        label: restaurant.name ?? "Unnamed",
      })),
    [restaurants.data]
  );

  const columns: Column<MenuItem>[] = [
    {
      id: "combo",
      header: "Combo",
      cell: (item) => (
        <IdentityCell
          square
          name={item.name ?? "Unnamed"}
          secondary={item.description}
          image={item.image}
        />
      ),
    },
    {
      id: "restaurant",
      header: "Restaurant",
      hideBelow: "md",
      cell: (item) => item.restaurant?.name || "—",
    },
    {
      id: "category",
      header: "Category",
      hideBelow: "lg",
      cell: (item) => item.category ?? "—",
    },
    {
      id: "price",
      header: "Price",
      align: "right",
      cell: (item) => <span className="tabular-nums">{currency(item.price)}</span>,
    },
    {
      id: "addons",
      header: "Add-ons",
      align: "right",
      hideBelow: "lg",
      cell: (item) => <span className="tabular-nums">{formatNumber(item.addons?.length ?? 0)}</span>,
    },
    {
      id: "availability",
      header: "Availability",
      cell: (item) => (
        <StatusBadge
          status={item.isAvailable === false ? "inactive" : "active"}
          label={item.isAvailable === false ? "Unavailable" : "Available"}
        />
      ),
    },
  ];

  const rows = items.data?.items ?? [];
  const available = rows.filter((item) => item.isAvailable !== false).length;

  return (
    <ResourceListPage
      title="Combos"
      description="Dishes with “combo” in their name, category or tags. Add one from the restaurant's own menu."
      breadcrumbs={[
        { label: "Dashboard", href: "/dashboard" },
        { label: "Menu", href: "/menu" },
        { label: "Combos" },
      ]}
      stats={
        <StatGrid columns={3}>
          <StatCard
            label="Combos"
            value={formatNumber(items.data?.total)}
            icon={Layers}
            tone="indigo"
            loading={items.isPending}
          />
          <StatCard
            label="Can be ordered now (page)"
            value={formatNumber(available)}
            icon={Layers}
            tone="emerald"
            loading={items.isPending}
          />
          <StatCard
            label="Out of stock (page)"
            value={formatNumber(rows.length - available)}
            icon={Layers}
            tone="violet"
            loading={items.isPending}
          />
        </StatGrid>
      }
      filters={
        <>
          <SearchField
            value={list.search}
            onChange={list.setSearch}
            placeholder="Search combos…"
          />
          <FilterSelect
            value={list.filters.restaurantId ?? ""}
            onChange={(value) => list.setFilter("restaurantId", value)}
            options={restaurantOptions}
            placeholder="All restaurants"
            allLabel="All restaurants"
          />
        </>
      }
      columns={columns}
      query={items}
      list={list}
      rowKey={(item) => item._id}
      emptyTitle="No combos yet"
      emptyDescription="Tag a dish “combo” on its restaurant's menu and it shows here."
    />
  );
}
