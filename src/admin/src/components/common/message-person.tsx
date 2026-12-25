"use client";

import * as React from "react";
import { toast } from "sonner";
import { CreateDialog } from "@/components/common/create-dialog";
import { useAdminAction } from "@/lib/queries";

export type MessageTarget = { name: string; userId?: string; restaurantId?: string };

/**
 * Writes to one restaurant, delivery partner or customer. The message goes to
 * the app on their phone and stays in its notification list.
 *
 * "Send Message" and "Chat" used to open the Support page with an id in the
 * address that the page never read, so there was no way to write to anybody.
 *
 * `dialog` goes on the page itself, not inside the menu that opens it: the
 * menu closes on the click and would take the form with it.
 */
export function useMessagePerson() {
  const [target, setTarget] = React.useState<MessageTarget | null>(null);
  const send = useAdminAction(["notifications"]);

  const dialog = (
    <CreateDialog
      open={target !== null}
      onOpenChange={(open) => !open && setTarget(null)}
      title={`Message ${target?.name ?? ""}`}
      description="Sent to the app on their phone, and kept in their notification list. They cannot reply to it."
      submitLabel="Send message"
      fields={[
        { name: "title", label: "Title", required: true, placeholder: "About your documents" },
        { name: "message", label: "Message", type: "textarea", required: true },
      ]}
      onSubmit={async (values) => {
        const result = (await send.mutateAsync({
          path: "/admin/notifications/person",
          method: "post",
          body: {
            userId: target?.userId,
            restaurantId: target?.restaurantId,
            title: values.title.trim(),
            message: values.message.trim(),
          },
        })) as { notification?: { sentCount?: number } } | undefined;
        toast.success(
          result?.notification?.sentCount
            ? `Sent to ${target?.name}`
            : `Saved in ${target?.name}'s app. Their phone has notifications off, so it did not ring.`
        );
      }}
    />
  );

  return { message: setTarget, dialog };
}
