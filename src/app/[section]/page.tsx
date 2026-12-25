import { notFound, redirect } from "next/navigation";
import { ModulePage } from "@/components/module-page";
import { moduleCatalog } from "@/lib/module-catalog";
import { getModuleData } from "@/lib/data/modules";
import { getCurrentUser } from "@/lib/current-user";
import { canAccessSection } from "@/lib/access";
import { getJobOrderActionOptions } from "@/lib/data/job-order-actions";
import { getDashboardData } from "@/lib/data/dashboard";
import { getInventoryActionOptions } from "@/lib/data/inventory-actions";

export const dynamic = "force-dynamic";

export function generateStaticParams() {
  return Object.keys(moduleCatalog).map((section) => ({ section }));
}

export default async function SectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ section: string }>;
  searchParams: Promise<{ page?: string; q?: string; filter?: string }>;
}) {
  const { section } = await params;
  const resolvedSearchParams = await searchParams;
  const page = Number(resolvedSearchParams.page ?? "1");
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }
  if (!canAccessSection(user, section)) {
    redirect("/");
  }
  const configPromise = getModuleData(
    section,
    Number.isFinite(page) ? page : 1,
    {
      search: resolvedSearchParams.q?.trim() ?? "",
      filter: resolvedSearchParams.filter?.trim() ?? "all",
    },
  );
  const needsJobOrderOptions = section === "job-orders";
  const needsInventoryOptions = [
    "inventory",
    "production",
    "warehouse",
    "quality-control",
  ].includes(section);
  const [config, jobOrderOptions, dashboard, inventoryOptions] =
    await Promise.all([
      configPromise,
      needsJobOrderOptions ? getJobOrderActionOptions() : Promise.resolve(null),
      needsJobOrderOptions ? getDashboardData(true) : Promise.resolve(null),
      needsInventoryOptions
        ? getInventoryActionOptions()
        : Promise.resolve(null),
    ]);

  if (!config) {
    notFound();
  }

  return (
    <ModulePage
      config={config}
      roles={user.roles}
      jobOrderOptions={jobOrderOptions}
      jobOrders={dashboard?.orders ?? []}
      inventoryOptions={inventoryOptions}
    />
  );
}
