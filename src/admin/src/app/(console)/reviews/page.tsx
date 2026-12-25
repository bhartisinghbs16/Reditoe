"use client";

import * as React from "react";
import Link from "next/link";
import { Clock, MessageSquare, Star, TrendingDown } from "lucide-react";
import { toast } from "sonner";
import { ResourceListPage } from "@/components/common/resource-page";
import { StatCard, StatGrid } from "@/components/common/stat-card";
import { IdentityCell } from "@/components/common/cells";
import { StatusBadge } from "@/components/common/status-badge";
import { FilterSelect, SearchField } from "@/components/common/filter-bar";
import { CreateDialog } from "@/components/common/create-dialog";
import { Button } from "@/components/ui/button";
import type { Column } from "@/components/common/data-table";
import { useAdminAction, useReviews } from "@/lib/queries";
import { useListState } from "@/lib/use-list-state";
import { date as formatDate, number as formatNumber } from "@/lib/format";
import { refDoc } from "@/lib/types";
import type { Customer, Restaurant, Review } from "@/lib/types";
import { cn } from "@/lib/utils";

const RATING_OPTIONS = [5, 4, 3, 2, 1].map((value) => ({
  value: String(value),
  label: `${value} star${value === 1 ? "" : "s"}`,
}));

/** A review reaches the app only once somebody here has approved it. */
const STATUS_OPTIONS = [
  { value: "pending", label: "Waiting for approval" },
  { value: "approved", label: "Shown in the app" },
  { value: "rejected", label: "Hidden" },
  { value: "flagged", label: "Reported" },
];

function Stars({ rating }: { rating?: number }) {
  const value = Math.round(rating ?? 0);
  return (
    <span className="inline-flex items-center gap-0.5" aria-label={`${value} out of 5`}>
      {Array.from({ length: 5 }).map((_, index) => (
        <Star
          key={index}
          className={cn(
            "size-3.5",
            index < value ? "fill-amber-400 text-amber-400" : "text-muted-foreground/40"
          )}
        />
      ))}
      <span className="ml-1 text-xs tabular-nums text-muted-foreground">
        {rating?.toFixed(1) ?? "—"}
      </span>
    </span>
  );
}

export default function ReviewsPage() {
  const list = useListState({ status: "", rating: "" });
  const reviews = useReviews(list.params);
  const act = useAdminAction(["reviews", "restaurants"]);
  const [replying, setReplying] = React.useState<Review | null>(null);

  const setStatus = (review: Review, status: "approved" | "rejected") =>
    act
      .mutateAsync({ path: `/admin/reviews/${review._id}/status`, body: { status } })
      .then(() =>
        toast.success(status === "approved" ? "Now shown in the app" : "Hidden from the app")
      )
      .catch((error: unknown) =>
        toast.error(error instanceof Error ? error.message : "Couldn't change that review")
      );

  const columns: Column<Review>[] = [
    {
      id: "customer",
      header: "Customer",
      cell: (review) => {
        const customer = refDoc<Customer>(review.userId);
        return (
          <IdentityCell
            name={customer?.name ?? "Anonymous"}
            secondary={formatDate(review.createdAt)}
            image={customer?.avatar ?? customer?.profilePhoto}
          />
        );
      },
    },
    {
      id: "rating",
      header: "Rating",
      cell: (review) => <Stars rating={review.rating} />,
    },
    {
      id: "comment",
      header: "Review",
      className: "max-w-md",
      cell: (review) => (
        <p className="line-clamp-2 text-sm text-pretty">
          {review.comment || <span className="text-muted-foreground">No comment</span>}
        </p>
      ),
    },
    {
      id: "restaurant",
      header: "Restaurant",
      hideBelow: "lg",
      cell: (review) => {
        const restaurant = refDoc<Restaurant>(review.restaurantId);
        if (!restaurant) return <span className="text-muted-foreground">—</span>;
        return (
          <Link
            href={`/restaurants/${restaurant._id}`}
            className="text-primary hover:underline"
            onClick={(event) => event.stopPropagation()}
          >
            {restaurant.name}
          </Link>
        );
      },
    },
    {
      id: "reply",
      header: "Reply",
      hideBelow: "xl",
      className: "max-w-xs",
      cell: (review) =>
        review.response?.text ? (
          <p className="line-clamp-2 text-sm text-pretty">{review.response.text}</p>
        ) : (
          <span className="text-muted-foreground">No reply</span>
        ),
    },
    {
      id: "status",
      header: "Status",
      cell: (review) => (
        <StatusBadge
          status={review.status ?? "pending"}
          label={STATUS_OPTIONS.find((option) => option.value === (review.status ?? "pending"))?.label}
        />
      ),
    },
    {
      id: "actions",
      header: "Action",
      align: "right",
      cell: (review) => (
        <div className="flex justify-end gap-2">
          {review.status !== "approved" && (
            <Button size="sm" disabled={act.isPending} onClick={() => setStatus(review, "approved")}>
              Approve
            </Button>
          )}
          {review.status !== "rejected" && (
            <Button
              variant="outline"
              size="sm"
              disabled={act.isPending}
              onClick={() => setStatus(review, "rejected")}
            >
              Hide
            </Button>
          )}
          <Button variant="outline" size="sm" onClick={() => setReplying(review)}>
            {review.response?.text ? "Edit reply" : "Reply"}
          </Button>
        </div>
      ),
    },
  ];

  const rows = reviews.data?.items ?? [];
  const average =
    rows.length > 0
      ? rows.reduce((sum, review) => sum + (review.rating ?? 0), 0) / rows.length
      : 0;

  return (
    <>
    <ResourceListPage
      title="Reviews & ratings"
      description="What customers say about restaurants. A review shows in the app once you approve it."
      breadcrumbs={[{ label: "Dashboard", href: "/dashboard" }, { label: "Reviews" }]}
      stats={
        <StatGrid columns={4}>
          <StatCard
            label="Total reviews"
            value={formatNumber(reviews.data?.total)}
            icon={MessageSquare}
            tone="indigo"
            loading={reviews.isPending}
          />
          <StatCard
            label="Average rating (page)"
            value={rows.length ? average.toFixed(2) : "—"}
            icon={Star}
            tone="amber"
            loading={reviews.isPending}
          />
          <StatCard
            label="Waiting for approval (page)"
            value={formatNumber(
              rows.filter((review) => (review.status ?? "pending") === "pending").length
            )}
            icon={Clock}
            tone="violet"
            loading={reviews.isPending}
          />
          <StatCard
            label="1–2 star (page)"
            value={formatNumber(
              rows.filter((review) => (review.rating ?? 0) <= 2 && review.rating).length
            )}
            icon={TrendingDown}
            tone="rose"
            loading={reviews.isPending}
          />
        </StatGrid>
      }
      filters={
        <>
          <SearchField
            value={list.search}
            onChange={list.setSearch}
            placeholder="Search review, customer or restaurant…"
          />
          <FilterSelect
            value={list.filters.status ?? ""}
            onChange={(value) => list.setFilter("status", value)}
            options={STATUS_OPTIONS}
            placeholder="All statuses"
            allLabel="All statuses"
          />
          <FilterSelect
            value={list.filters.rating ?? ""}
            onChange={(value) => list.setFilter("rating", value)}
            options={RATING_OPTIONS}
            placeholder="All ratings"
            allLabel="All ratings"
          />
        </>
      }
      columns={columns}
      query={reviews}
      list={list}
      rowKey={(review) => review._id}
      emptyTitle="No reviews found"
    />

    <CreateDialog
      open={replying !== null}
      onOpenChange={(open) => !open && setReplying(null)}
      title="Reply to this review"
      description={replying?.comment ? `"${replying.comment}"` : undefined}
      initial={{ text: replying?.response?.text ?? "" }}
      submitLabel="Save reply"
      fields={[
        {
          name: "text",
          label: "Reply",
          type: "textarea",
          required: true,
          placeholder: "Thank you for telling us. We have spoken to the restaurant.",
        },
      ]}
      onSubmit={async (values) => {
        await act.mutateAsync({
          path: `/admin/reviews/${replying!._id}/response`,
          method: "post",
          body: { text: values.text.trim() },
        });
        toast.success("Reply saved");
      }}
    />
    </>
  );
}
