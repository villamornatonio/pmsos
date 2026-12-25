import { OperationsDashboard } from "@/components/operations-dashboard";
import { getDashboardData } from "@/lib/data/dashboard";
import { getCurrentUser } from "@/lib/current-user";
import { redirect } from "next/navigation";
import { getJobOrderActionOptions } from "@/lib/data/job-order-actions";
import { getInventoryActionOptions } from "@/lib/data/inventory-actions";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const [data, jobOrderOptions, operationalOptions] = await Promise.all([
    getDashboardData(),
    getJobOrderActionOptions(),
    getInventoryActionOptions(),
  ]);
  return (
    <OperationsDashboard
      data={data}
      userName={user.name}
      businessDate={new Intl.DateTimeFormat("en-NZ", {
        weekday: "long",
        day: "numeric",
        month: "long",
        timeZone: "Pacific/Auckland",
      }).format(new Date())}
      canManageJobOrders={user.roles.includes("ADMIN")}
      canRunProduction={
        user.roles.includes("ADMIN") || user.roles.includes("QC")
      }
      jobOrderOptions={jobOrderOptions}
      operationalOptions={operationalOptions}
    />
  );
}
