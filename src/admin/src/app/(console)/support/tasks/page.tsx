"use client";

import * as React from "react";
import { Check, CircleCheck, ClipboardList, Clock, Pencil, Plus, Trash2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { ResourceListPage } from "@/components/common/resource-page";
import { StatCard, StatGrid } from "@/components/common/stat-card";
import { StackedCell } from "@/components/common/cells";
import { StatusBadge, type Tone } from "@/components/common/status-badge";
import { FilterSelect, SearchField } from "@/components/common/filter-bar";
import type { Column } from "@/components/common/data-table";
import { Button } from "@/components/ui/button";
import { useAdminAction, useCreateTask, useTasks } from "@/lib/queries";
import { useListState } from "@/lib/use-list-state";
import { CreateDialog } from "@/components/common/create-dialog";
import { ConfirmDialog, type ConfirmRequest } from "@/components/common/confirm-dialog";
import { date as formatDate, number as formatNumber, relativeTime, titleCase } from "@/lib/format";
import type { AdminTask } from "@/lib/types";

const STATUS_OPTIONS = [
  { value: "pending", label: "To do" },
  { value: "completed", label: "Done" },
];

const PRIORITIES = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

function priorityTone(priority?: string): Tone {
  switch ((priority ?? "").toLowerCase()) {
    case "high":
      return "warning";
    case "medium":
      return "info";
    default:
      return "neutral";
  }
}

/** Anything due before today that isn't done is overdue. */
function isOverdue(task: AdminTask) {
  if (!task.dueDate) return false;
  // Due "today" is still on time until the day is over.
  const endOfDay = new Date(task.dueDate).setHours(23, 59, 59, 999);
  return task.status !== "completed" && endOfDay < Date.now();
}

export default function TasksPage() {
  const list = useListState({ status: "", priority: "" });
  const tasks = useTasks(list.params);
  const createTask = useCreateTask();
  const act = useAdminAction(["tasks"]);
  const [creating, setCreating] = React.useState(false);
  const [editing, setEditing] = React.useState<AdminTask | null>(null);
  const [confirming, setConfirming] = React.useState<ConfirmRequest | null>(null);

  const columns: Column<AdminTask>[] = [
    {
      id: "task",
      header: "Task",
      cell: (task) => (
        <StackedCell primary={task.title ?? "Untitled"} secondary={task.description} />
      ),
    },
    {
      id: "priority",
      header: "Priority",
      cell: (task) => (
        <StatusBadge tone={priorityTone(task.priority)} label={titleCase(task.priority)} />
      ),
    },
    {
      id: "due",
      header: "Due",
      hideBelow: "lg",
      cell: (task) =>
        task.dueDate ? (
          <StackedCell
            primary={
              <span className={isOverdue(task) ? "text-danger" : undefined}>
                {formatDate(task.dueDate)}
              </span>
            }
            secondary={relativeTime(task.dueDate)}
          />
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      id: "status",
      header: "Status",
      cell: (task) => (
        <StatusBadge
          status={task.status}
          label={task.status === "completed" ? "Done" : "To do"}
        />
      ),
    },
    {
      id: "actions",
      header: "Action",
      align: "right",
      cell: (task) => (
        <div className="flex justify-end gap-2">
          {task.status !== "completed" && (
            <Button
              size="sm"
              disabled={act.isPending}
              onClick={() =>
                act
                  .mutateAsync({ path: `/admin/tasks/${task._id}/complete`, method: "put" })
                  .then(() => toast.success("Marked as done"))
                  .catch((error: unknown) =>
                    toast.error(error instanceof Error ? error.message : "Couldn't change that task")
                  )
              }
            >
              <Check className="size-3.5" />
              Done
            </Button>
          )}
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={`Edit ${task.title ?? "task"}`}
            onClick={() => setEditing(task)}
          >
            <Pencil className="size-3.5" />
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={`Delete ${task.title ?? "task"}`}
            onClick={() =>
              setConfirming({
                title: "Delete this task?",
                description: `"${task.title ?? "Untitled"}" is removed for good.`,
                confirmLabel: "Delete task",
                destructive: true,
                run: async () => {
                  await act.mutateAsync({ path: `/admin/tasks/${task._id}`, method: "delete" });
                  toast.success("Task deleted");
                },
              })
            }
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      ),
    },
  ];

  const rows = tasks.data?.items ?? [];

  return (
    <>
    <ResourceListPage
      title="Tasks"
      description="Your own list of things to follow up. Other admins have their own."
      breadcrumbs={[
        { label: "Dashboard", href: "/dashboard" },
        { label: "Support", href: "/support" },
        { label: "Tasks" },
      ]}
      actions={
        <Button size="lg" onClick={() => setCreating(true)}>
          <Plus className="size-4" />
          New task
        </Button>
      }
      stats={
        <StatGrid columns={4}>
          <StatCard
            label="Tasks"
            value={formatNumber(tasks.data?.total)}
            icon={ClipboardList}
            tone="indigo"
            loading={tasks.isPending}
          />
          <StatCard
            label="To do (page)"
            value={formatNumber(rows.filter((task) => task.status !== "completed").length)}
            icon={Clock}
            tone="amber"
            loading={tasks.isPending}
          />
          <StatCard
            label="Overdue (page)"
            value={formatNumber(rows.filter(isOverdue).length)}
            icon={TriangleAlert}
            tone="rose"
            loading={tasks.isPending}
          />
          <StatCard
            label="Done (page)"
            value={formatNumber(rows.filter((task) => task.status === "completed").length)}
            icon={CircleCheck}
            tone="emerald"
            loading={tasks.isPending}
          />
        </StatGrid>
      }
      filters={
        <>
          <SearchField
            value={list.search}
            onChange={list.setSearch}
            placeholder="Search tasks…"
          />
          <FilterSelect
            value={list.filters.status ?? ""}
            onChange={(value) => list.setFilter("status", value)}
            options={STATUS_OPTIONS}
            placeholder="All statuses"
            allLabel="All statuses"
          />
          <FilterSelect
            value={list.filters.priority ?? ""}
            onChange={(value) => list.setFilter("priority", value)}
            options={PRIORITIES}
            placeholder="All priorities"
            allLabel="All priorities"
          />
        </>
      }
      columns={columns}
      query={tasks}
      list={list}
      rowKey={(task) => task._id}
      emptyTitle="No tasks"
      emptyDescription="Create a task to track follow-up work."
    />

    <ConfirmDialog request={confirming} onClose={() => setConfirming(null)} />

    <CreateDialog
      open={creating || editing !== null}
      onOpenChange={(open) => {
        setCreating(open && creating);
        if (!open) setEditing(null);
      }}
      title={editing ? "Edit task" : "New task"}
      submitLabel={editing ? "Save changes" : "Create"}
      initial={{
        title: editing?.title ?? "",
        description: editing?.description ?? "",
        priority: editing?.priority ?? "medium",
        dueDate: editing?.dueDate?.slice(0, 10) ?? "",
      }}
      fields={[
        { name: "title", label: "Title", required: true, placeholder: "Call MK Fast Foods about the missing invoice" },
        {
          name: "description",
          label: "Description",
          type: "textarea",
          required: true,
          placeholder: "What needs doing, and anything the next person needs to know.",
        },
        {
          name: "priority",
          label: "Priority",
          type: "select",
          required: true,
          options: PRIORITIES,
        },
        { name: "dueDate", label: "Due", type: "date", required: true },
      ]}
      onSubmit={async (values) => {
        if (editing) {
          await act.mutateAsync({ path: `/admin/tasks/${editing._id}`, method: "put", body: values });
          toast.success("Task saved");
          return;
        }
        await createTask.mutateAsync(values);
        toast.success("Task created");
      }}
    />
    </>
  );
}
