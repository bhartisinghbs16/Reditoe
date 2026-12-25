import { WithdrawalsPage } from "@/components/finance/withdrawals-page";

export default function VendorWithdrawalsPage() {
  return (
    <WithdrawalsPage
      kind="vendor"
      breadcrumbs={[
        { label: "Dashboard", href: "/dashboard" },
        { label: "Finance", href: "/finance" },
        { label: "Vendor withdrawals" },
      ]}
    />
  );
}
