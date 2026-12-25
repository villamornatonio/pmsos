import Link from "next/link";
import { ArrowLeft, Boxes, Package, UserRound } from "lucide-react";
import { notFound, redirect } from "next/navigation";
import { ModuleActionButton } from "@/components/module-action-button";
import { canAccessSection } from "@/lib/access";
import { getDashboardData } from "@/lib/data/dashboard";
import { getCurrentUser } from "@/lib/current-user";
import { getJobOrderActionOptions } from "@/lib/data/job-order-actions";
import { getInventoryActionOptions } from "@/lib/data/inventory-actions";
import { PalletLabelButton } from "@/components/pallet-label-button";

export const dynamic = "force-dynamic";

export default async function JobOrderDetailPage({
  params,
}: {
  params: Promise<{ order: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!canAccessSection(user, "job-orders")) redirect("/");

  const { order: encodedOrder } = await params;
  const data = await getDashboardData(true);
  const order = data.orders.find(
    (item) => item.number === decodeURIComponent(encodedOrder),
  );
  if (!order) notFound();

  const isAdmin = user.roles.includes("ADMIN");
  const canStart = user.roles.includes("QC") || isAdmin;
  const [actionOptions, operationalOptions] = await Promise.all([
    getJobOrderActionOptions(),
    getInventoryActionOptions(),
  ]);
  const priorityOptions = ["Low", "Normal", "High", "Urgent"].map((value) => ({
    value,
    label: value,
  }));
  const assignedShift =
    order.shift === "Not started" ? actionOptions.shifts[0]?.value ?? "" : order.shift;
  const assignedQc = actionOptions.qcUsers.find(
    (option) => option.label.startsWith(order.qc),
  )?.value ?? "";
  const canRelease = order.status === "Awaiting Stock";
  const canStartProduction =
    !order.currentSessionOpen &&
    ["Ready for Production", "In Progress"].includes(order.status);

  return (
    <div>
      <div className="page-heading job-detail-heading">
        <div>
          <Link href="/job-orders" className="text-button">
            <ArrowLeft /> All job orders
          </Link>
          <p className="eyebrow">Job order details</p>
          <h1>{order.number}</h1>
          <p>{order.product} · {order.customer}</p>
        </div>
        <div className="heading-actions">
          {order.status === "Completed" && <PalletLabelButton order={order} />}
          {canStart && order.currentSessionOpen && (
            <ModuleActionButton
              section="production"
              action="record"
              label="Record output"
              initialValues={{
                session: order.currentSessionNumber ?? "",
              }}
              options={{ container: [] }}
              dependentOptions={{
                field: "container",
                dependsOn: "session",
                values: operationalOptions.sessionContainers,
              }}
              hiddenFields={["session"]}
              help={`Record packed output and container usage for ${order.currentSessionNumber}. Enter the actual weights recorded by QC.`}
              submitLabel="Record output"
            />
          )}
          {canStart && canStartProduction && (
            <ModuleActionButton
              section="production"
              action="start"
              label="Start production"
              initialValues={{
                order: order.number,
                shift: assignedShift,
              }}
              options={{ shift: actionOptions.shifts }}
              hiddenFields={["order"]}
              help={`Start a production session for ${order.number} using the assigned shift. The assigned QC is ${order.qc}.`}
              submitLabel="Start session"
            />
          )}
          {isAdmin && (
            <>
              <ModuleActionButton
                section="job-orders"
                action="edit"
                label="Edit order"
                initialValues={{
                  order: order.number,
                  customer: order.customer,
                  product: order.product,
                  required_weight: order.requiredKg,
                  priority: order.priority,
                  planned_start_at: datetimeLocal(order.plannedStartAt),
                  due_at: datetimeLocal(order.due),
                  weight_per_box: order.weightPerBoxKg,
                  boxes_per_pallet: order.boxesPerPallet,
                  instructions: order.instructions ?? "",
                  notes: order.notes ?? "",
                }}
                options={{
                  product: actionOptions.products,
                  priority: priorityOptions,
                }}
                hiddenFields={["order"]}
                help={`Update planning details for ${order.number}. The order number is fixed to prevent breaking traceability.`}
                submitLabel="Save order"
              />
              <ModuleActionButton
                section="job-orders"
                action="assign"
                label="Assign QC & shift"
                initialValues={{
                  order: order.number,
                  qc_email: assignedQc,
                  shift: assignedShift,
                }}
                options={{
                  qc_email: actionOptions.qcUsers,
                  shift: actionOptions.shifts,
                }}
                hiddenFields={["order"]}
                help={`Assign one active QC operator and shift to ${order.number}.`}
                submitLabel="Assign operator"
              />
              {canRelease && (
                <ModuleActionButton
                  section="job-orders"
                  action="release"
                  label="Release order"
                  initialValues={{ order: order.number }}
                  hiddenFields={["order"]}
                  help={`Release ${order.number} only after raw product and mandatory packaging have been allocated.`}
                  submitLabel="Verify & release"
                />
              )}
            </>
          )}
        </div>
      </div>

      <section className="metrics-grid">
        <article className="metric-card">
          <span className="metric-label">Progress</span>
          <div className="metric-value"><strong>{Math.round(order.progress)}%</strong></div>
          <div className="metric-foot">{formatNumber(order.packedKg)} of {formatNumber(order.requiredKg)} kg packed</div>
        </article>
        <article className="metric-card">
          <span className="metric-label">QC operator</span>
          <div className="metric-value"><strong>{order.qc}</strong></div>
          <div className="metric-foot">{order.shift}</div>
        </article>
        <article className="metric-card">
          <span className="metric-label">Raw product</span>
          <div className="metric-value"><strong>{order.productReady ? "Ready" : "Shortage"}</strong></div>
          <div className="metric-foot">{formatNumber(order.productOnHandKg)} kg on hand</div>
        </article>
        <article className="metric-card">
          <span className="metric-label">Packaging</span>
          <div className="metric-value"><strong>{order.packagingStatus}</strong></div>
          <div className="metric-foot">{order.packagingRequirements.length} configured materials</div>
        </article>
      </section>

      <div className="module-grid job-detail-grid">
        <section className="panel">
          <div className="panel-header">
            <div><h2>Production by shift</h2><p>Completed output for this job order</p></div>
          </div>
          <div className="job-detail-shifts">
            {order.shiftSummary.length ? order.shiftSummary.map((shift) => (
              <article key={shift.name}>
                <div className="job-detail-shift-icon"><Boxes /></div>
                <div>
                  <strong>{shift.name}</strong>
                  <small>{shift.qcOperators.join(", ") || "QC not assigned"}</small>
                </div>
                <div className="shift-output">
                  <strong>{formatNumber(shift.packedKg)} kg</strong>
                  <small>{shift.boxes} boxes · {shift.pallets} pallets</small>
                  <small>{formatNumber(shift.wasteKg)} kg waste</small>
                </div>
              </article>
            )) : <div className="empty-state">No shifts recorded yet.</div>}
          </div>
        </section>

        <aside className="module-aside">
          <section className="panel job-detail-panel">
            <p className="eyebrow">Material readiness</p>
            <h2>{order.productReady ? "Product available" : "Product shortage"}</h2>
            <div className="availability-list">
              <div><span>On hand</span><strong>{formatNumber(order.productOnHandKg)} kg</strong></div>
              <div><span>Reserved for order</span><strong>{formatNumber(order.productReservedKg)} kg</strong></div>
              <div><span>Reserved elsewhere</span><strong>{formatNumber(order.productReservedOtherKg)} kg</strong></div>
            </div>
          </section>
          <section className="panel job-detail-panel">
            <p className="eyebrow">Packaging</p>
            <h2>{order.packagingStatus}</h2>
            <div className="job-detail-materials">
              {order.packagingRequirements.map((material) => (
                <div key={material.materialId}>
                  <Package />
                  <div><strong>{material.name}</strong><small>{material.sku}</small></div>
                  <span className={material.shortage > 0 ? "danger-text" : "positive-text"}>
                    {material.shortage > 0 ? `${formatNumber(material.shortage)} short` : "Ready"}
                  </span>
                </div>
              ))}
              {!order.packagingRequirements.length && (
                <p className="empty-detail">No mandatory packaging requirements configured.</p>
              )}
            </div>
          </section>
          <section className="panel job-detail-panel">
            <p className="eyebrow">Assignment</p>
            <div className="operator-summary">
              <span><UserRound /></span>
              <div><strong>{order.qc}</strong><small>{order.shift}</small></div>
            </div>
            <p className="job-detail-handover">Last handover: {order.lastHandover}</p>
          </section>
        </aside>
      </div>
    </div>
  );
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-NZ", { maximumFractionDigits: 1 }).format(value);
}

function datetimeLocal(value: string | null): string {
  if (!value) return "";
  const parsed = new Date(
    /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value,
  );
  if (Number.isNaN(parsed.getTime())) return "";
  const local = new Date(parsed.getTime() - parsed.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}
