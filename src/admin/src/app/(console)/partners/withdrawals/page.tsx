import { WithdrawalsPage } from "@/components/finance/withdrawals-page";

export default function RiderWithdrawalsPage() {
  return (
    <WithdrawalsPage
      kind="rider"
      breadcrumbs={[
        { label: "Dashboard", href: "/dashboard" },
        { label: "Delivery partners", href: "/partners" },
        { label: "Withdrawals" },
      ]}
    />
  );
}
