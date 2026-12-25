"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  Boxes,
  CalendarDays,
  ClipboardCheck,
  ClipboardList,
  CheckCircle2,
  Factory,
  FileDown,
  Package,
  PackageCheck,
  PackageMinus,
  PackagePlus,
  Search,
  Scale,
  UserRound,
  Warehouse,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { DashboardData, JobOrder } from "@/lib/types";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { ModuleActionButton } from "@/components/module-action-button";
import type { JobOrderActionOptions } from "@/lib/data/job-order-actions";
import type { InventoryActionOptions } from "@/lib/data/inventory-actions";
import { PalletLabelButton } from "@/components/pallet-label-button";

export function OperationsDashboard({
  data,
  userName,
  businessDate,
  canManageJobOrders,
  jobOrderOptions,
  operationalOptions,
  canRunProduction,
}: {
  data: DashboardData;
  userName: string;
  businessDate: string;
  canManageJobOrders: boolean;
  jobOrderOptions: JobOrderActionOptions;
  operationalOptions: InventoryActionOptions;
  canRunProduction: boolean;
}) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [priority, setPriority] = useState("all");
  const [orderPage, setOrderPage] = useState(1);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const selectedOrder =
    data.orders.find((order) => order.id === selectedOrderId) ?? null;

  useEffect(() => {
    if (data.source !== "supabase") return;

    const supabase = createSupabaseBrowserClient();
    const channel = supabase
      .channel("operations-dashboard")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "production_sessions" },
        () => router.refresh(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "job_orders" },
        () => router.refresh(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "inventory_containers" },
        () => router.refresh(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "production_variances" },
        () => router.refresh(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "qc_shift_signoffs" },
        () => router.refresh(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "qc_final_signoffs" },
        () => router.refresh(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "packaging_inventory" },
        () => router.refresh(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "inventory_reservations" },
        () => router.refresh(),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "packaging_reservations" },
        () => router.refresh(),
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [data.source, router]);

  const filteredOrders = useMemo(() => {
    const query = search.trim().toLowerCase();
    return data.orders.filter((order) => {
      const matchesPriority =
        priority === "all" || order.priority.toLowerCase() === priority;
      const matchesSearch =
        !query ||
        order.number.toLowerCase().includes(query) ||
        order.product.toLowerCase().includes(query) ||
        order.customer.toLowerCase().includes(query) ||
        order.qc.toLowerCase().includes(query) ||
        order.shift.toLowerCase().includes(query);
      return matchesPriority && matchesSearch;
    });
  }, [data.orders, priority, search]);
  const orderPageSize = 5;
  const orderPageCount = Math.max(
    1,
    Math.ceil(filteredOrders.length / orderPageSize),
  );
  const currentOrderPage = Math.min(orderPage, orderPageCount);
  const visibleOrders = filteredOrders.slice(
    (currentOrderPage - 1) * orderPageSize,
    currentOrderPage * orderPageSize,
  );

  const productionTrend = data.productionTrend ?? [];
  const recentActivity = data.recentActivity ?? [];
  const shiftNames = ["Morning", "Afternoon", "Night"];
  const chartMaximum = Math.max(
    1,
    ...productionTrend.flatMap((day) =>
      day.shifts.map((shift) => shift.packedKg),
    ),
  );
  const trendTotal = productionTrend.reduce(
    (total, day) => total + day.packedKg,
    0,
  );
  const today = productionTrend.find((day) => day.label === "Today");
  const previousDayPacked =
    productionTrend.find((day) => day.label !== "Today")?.packedKg ?? 0;
  const packedChange =
    previousDayPacked > 0
      ? (((today?.packedKg ?? data.metrics.packedTodayKg) - previousDayPacked) /
          previousDayPacked) *
        100
      : null;
  const packedChangeFoot =
    packedChange === null
      ? "No comparison"
      : `${packedChange >= 0 ? "+" : ""}${packedChange.toFixed(1)}%`;
  const highPriorityOrders = data.orders.filter((order) =>
    ["High", "Urgent"].includes(order.priority),
  ).length;

  const metrics = [
    {
      label: "Packed today",
      value: formatNumber(data.metrics.packedTodayKg),
      unit: "kg",
      foot: packedChangeFoot,
      description:
        packedChange === null ? "no previous-day output" : "vs. previous day",
      icon: PackageCheck,
      tone: "",
      positive: (packedChange ?? 0) >= 0,
    },
    {
      label: "Active job orders",
      value: data.metrics.activeOrders.toString(),
      unit: "orders",
      foot: `${highPriorityOrders} high priority`,
      description: "requiring attention",
      icon: ClipboardList,
      tone: "orange",
      positive: false,
    },
    {
      label: "Output today",
      value: data.metrics.boxesToday.toString(),
      unit: "boxes",
      foot: `${data.metrics.palletsToday} pallets`,
      description: "completed today",
      icon: Boxes,
      tone: "",
      positive: true,
    },
    {
      label: "Waste & variance",
      value: formatNumber(data.metrics.wasteTodayKg),
      unit: "kg waste",
      foot: `${formatNumber(data.metrics.varianceTodayKg)} kg`,
      description: "unexplained variance",
      icon: Scale,
      tone: "amber",
      positive: false,
    },
  ];

  return (
    <div>
      <div className="page-heading">
        <div>
          <p className="eyebrow">Operations overview</p>
          <h1>Welcome, {userName}</h1>
          <p>
            {businessDate} · Auckland, New Zealand · Operations overview
          </p>
        </div>
        <div className="heading-actions">
          <Link href="/api/reports?section=job-orders" className="button">
            <FileDown />
            Export report
          </Link>
          <Link href="/job-orders" className="button primary">
            <PackagePlus />
            New job order
          </Link>
        </div>
      </div>

      {data.source === "demo" && (
        <div className="data-mode">
          <i />
          Seeded operations view · Connect Supabase environment variables for live data
        </div>
      )}

      <section className="metrics-grid" aria-label="Today's production metrics">
        {metrics.map((metric) => {
          const Icon = metric.icon;
          return (
            <article className={`metric-card ${metric.tone}`} key={metric.label}>
              <div className="metric-top">
                <span className="metric-label">{metric.label}</span>
                <span className="metric-icon">
                  <Icon />
                </span>
              </div>
              <div className="metric-value">
                <strong>{metric.value}</strong>
                <small>{metric.unit}</small>
              </div>
              <div className="metric-foot">
                <span className={metric.positive ? "positive" : "warning"}>
                  {metric.foot}
                </span>
                <span>{metric.description}</span>
              </div>
            </article>
          );
        })}
      </section>

      <div className="dashboard-grid">
        <div className="main-stack">
          <section className="panel">
            <div className="panel-header">
              <div>
                <h2>Active job orders</h2>
                <p>Production status, cumulative output and next actions</p>
              </div>
              <Link href="/job-orders" className="text-button">
                View all orders <ArrowRight />
              </Link>
            </div>
            <div className="table-toolbar">
              <label className="search-control">
                <Search />
                <input
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    setOrderPage(1);
                  }}
                  placeholder="Search job order, product or customer"
                  aria-label="Search job orders"
                />
              </label>
              <select
                className="filter-select"
                aria-label="Filter by priority"
                value={priority}
                onChange={(event) => {
                  setPriority(event.target.value);
                  setOrderPage(1);
                }}
              >
                <option value="all">All priorities</option>
                <option value="urgent">Urgent</option>
                <option value="high">High</option>
                <option value="normal">Normal</option>
                <option value="low">Low</option>
              </select>
            </div>
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Job order</th>
                    <th>Priority</th>
                    <th>QC / shift</th>
                    <th>Product</th>
                    <th>Packaging</th>
                    <th>Production progress</th>
                    <th>Status</th>
                    <th>Due</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {visibleOrders.map((order) => (
                    <OrderRow
                      key={order.id}
                      order={order}
                      onOpen={() => setSelectedOrderId(order.id)}
                    />
                  ))}
                </tbody>
              </table>
            </div>
            {filteredOrders.length === 0 && (
              <div className="empty-state">
                No job orders match the current search and filters.
              </div>
            )}
            {filteredOrders.length > 0 && (
              <div className="table-pagination" aria-label="Job order pagination">
                <span>
                  Showing {(currentOrderPage - 1) * orderPageSize + 1}-
                  {Math.min(
                    currentOrderPage * orderPageSize,
                    filteredOrders.length,
                  )} of {filteredOrders.length}
                </span>
                <div>
                  <button
                    className="button"
                    type="button"
                    disabled={currentOrderPage <= 1}
                    onClick={() =>
                      setOrderPage((value) => Math.max(1, value - 1))
                    }
                  >
                    Previous
                  </button>
                  <span>
                    Page {currentOrderPage} of {orderPageCount}
                  </span>
                  <button
                    className="button"
                    type="button"
                    disabled={currentOrderPage >= orderPageCount}
                    onClick={() =>
                      setOrderPage((value) =>
                        Math.min(orderPageCount, value + 1),
                      )
                    }
                  >
                    Next
                  </button>
                </div>
              </div>
            )}
          </section>

          <section className="panel">
            <div className="panel-header">
              <div>
                <h2>Production trend</h2>
                <p>Packed kilograms, boxes and pallets by shift over the last 7 days</p>
              </div>
              <button className="button">
                <CalendarDays />
                Last 7 days
              </button>
            </div>
            <div className="production-chart">
              <div className="chart-summary">
                <div className="chart-total">
                  {formatNumber(trendTotal)}<span>kg packed</span>
                </div>
                <div className="chart-legend">
                  <span>
                    <i /> Morning
                  </span>
                  <span>
                    <i /> Afternoon
                  </span>
                  <span>
                    <i /> Night
                  </span>
                </div>
              </div>
              <div className="bar-chart" aria-label="Seven day production chart">
                {[...productionTrend]
                  .sort((left, right) =>
                    left.label === "Today"
                      ? -1
                      : right.label === "Today"
                        ? 1
                        : 0,
                  )
                  .map((day) => (
                  <div className="bar-group" key={day.label}>
                    <div className="shift-bars">
                      {shiftNames.map((shiftName, index) => {
                        const shift = day.shifts.find((item) =>
                          item.name.toLowerCase().includes(shiftName.toLowerCase()),
                        );
                        const packedKg = shift?.packedKg ?? 0;
                        return (
                          <div
                            className="bar-column"
                            key={`${day.label}-${shiftName}`}
                            aria-label={`${day.label} ${shiftName} shift: ${formatNumber(packedKg)} kilograms`}
                            title={`${day.label} · ${shiftName}: ${formatNumber(packedKg)} kg, ${shift?.boxes ?? 0} boxes, ${shift?.pallets ?? 0} pallets`}
                          >
                            <span className="bar-output">
                              {formatNumber(packedKg)} kg
                            </span>
                            <span
                              className={`bar shift-${index}`}
                              style={{
                                height: `${packedKg === 0 ? 2 : Math.max(4, (packedKg / chartMaximum) * 100)}%`,
                              }}
                            />
                            <span className="bar-shift-name">
                              {shiftName.slice(0, 1)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                    <span className="bar-total">
                      {formatNumber(day.packedKg)} kg
                    </span>
                  </div>
                ))}
              </div>
              <div className="chart-labels">
                {productionTrend.map((day) => (
                  <span key={day.label}>{day.label}</span>
                ))}
              </div>
            </div>
            <details className="shift-breakdown">
              <summary>Shift completion details</summary>
              <div className="shift-breakdown-grid">
                {productionTrend.map((day) => (
                  <div className="shift-day" key={day.label}>
                    <strong>{day.label}</strong>
                    <div>
                      {day.shifts.map((shift) => (
                        <span key={shift.id}>
                          <b>{shift.name}</b>
                          {formatNumber(shift.packedKg)} kg · {shift.boxes} boxes · {shift.pallets} pallets
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </details>
          </section>
        </div>

        <aside className="side-stack">
          <section className="panel">
            <div className="panel-header">
              <div>
                <h2>Quick actions</h2>
                <p>High-frequency production tasks</p>
              </div>
            </div>
            <div className="quick-actions">
              <Link className="quick-action" href="/inventory">
                <div>
                  <span className="quick-action-icon">
                    <PackagePlus />
                  </span>
                  <strong>Receive stock</strong>
                  <small>Register bins or boxes</small>
                </div>
              </Link>
              <Link className="quick-action" href="/production">
                <div>
                  <span className="quick-action-icon">
                    <Factory />
                  </span>
                  <strong>Record output</strong>
                  <small>Current shift session</small>
                </div>
              </Link>
              <Link className="quick-action" href="/inventory">
                <div>
                  <span className="quick-action-icon">
                    <PackageMinus />
                  </span>
                  <strong>Repack leftovers</strong>
                  <small>Create traced containers</small>
                </div>
              </Link>
              <Link className="quick-action" href="/quality-control">
                <div>
                  <span className="quick-action-icon">
                    <ClipboardCheck />
                  </span>
                  <strong>Shift handover</strong>
                  <small>Reconcile and sign off</small>
                </div>
              </Link>
            </div>
            <div className="quick-activity">
              <div className="quick-activity-heading">
                <h3>Recent activity</h3>
                <span>Audited events</span>
              </div>
              <div className="activity-list">
                {recentActivity.length ? (
                  recentActivity.slice(0, 5).map((activity) => (
                    <Activity
                      key={`${activity.title}-${activity.time}-${activity.detail}`}
                      {...activity}
                    />
                  ))
                ) : (
                  <div className="activity-empty">
                    No audited activity has been recorded yet.
                  </div>
                )}
              </div>
            </div>
          </section>

          <section className="panel">
            <div className="panel-header">
              <div>
                <h2>Warehouse bays</h2>
                <p>Live inventory by location</p>
              </div>
              <Link href="/warehouse" className="text-button">
                View map <ArrowRight />
              </Link>
            </div>
            <div className="bay-list">
              {data.bays.slice(0, 5).map((bay) => (
                <div className="bay-item" key={bay.number}>
                  <span className="bay-number">{bay.number}</span>
                  <div className="bay-details">
                    <strong>{bay.name}</strong>
                    <span>{bay.products.join(" · ")}</span>
                  </div>
                  <div className="bay-weight">
                    <strong>{formatNumber(bay.weightKg)} kg</strong>
                    <small>{bay.containers} containers</small>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="panel">
            <div className="panel-header">
              <div>
                <h2>QC attention</h2>
                <p>Approvals and variance reviews</p>
              </div>
              <span className="status-pill qc-pending">
                {data.metrics.qcPending} pending
              </span>
            </div>
            <div className="qc-alert">
              <div className="qc-alert-top">
                <span className="qc-alert-icon">
                  <AlertTriangle />
                </span>
                <strong>
                  {data.qcAttention
                    ? "Variance exceeds 0.5 kg tolerance"
                    : "No unresolved variance exceptions"}
                </strong>
              </div>
              <p>
                {data.qcAttention
                  ? `${data.qcAttention.jobNumber} has ${formatNumber(data.qcAttention.varianceKg)} kg unexplained variance. ${data.qcAttention.explanation}`
                  : "All submitted production records are within tolerance or have completed review."}
              </p>
              <Link href="/quality-control" className="button">
                Review variance <ArrowRight />
              </Link>
            </div>
          </section>

        </aside>
      </div>
      {selectedOrder && (
        <JobOrderDetails
          order={selectedOrder}
          canManage={canManageJobOrders}
          options={jobOrderOptions}
          operationalOptions={operationalOptions}
          canRunProduction={canRunProduction}
          onClose={() => setSelectedOrderId(null)}
        />
      )}
    </div>
  );
}

function OrderRow({
  order,
  onOpen,
}: {
  order: JobOrder;
  onOpen: () => void;
}) {
  const statusClass = order.status.toLowerCase().replaceAll(" ", "-");

  return (
    <tr>
      <td>
        <div className="order-identity">
          <span className="order-icon">
            <Warehouse />
          </span>
          <div>
            <button className="order-link" onClick={onOpen}>
              {order.number}
            </button>
            <small>
              {order.product} · {order.customer}
            </small>
          </div>
        </div>
      </td>
      <td>
        <span className={`priority ${order.priority.toLowerCase()}`}>
          <i />
          {order.priority}
        </span>
      </td>
      <td className="operator-cell">
        <strong>
          <UserRound />
          {order.qc}
        </strong>
        <small>{order.shift}</small>
      </td>
      <td>
        <ReadinessBadge
          ready={order.productReady}
          label={order.productReady ? "Enough product" : "Product shortage"}
        />
        <small className="readiness-detail">
          {formatNumber(order.productOnHandKg)} kg on hand
        </small>
      </td>
      <td>
        <ReadinessBadge
          ready={order.packagingStatus === "Ready"}
          label={
            order.packagingStatus === "Not configured"
              ? "Not configured"
              : order.packagingStatus === "Ready"
                ? "Packaging ready"
                : "Packaging shortage"
          }
          neutral={order.packagingStatus === "Not configured"}
        />
        <small className="readiness-detail">
          {order.packagingRequirements.length} material
          {order.packagingRequirements.length === 1 ? "" : "s"}
        </small>
      </td>
      <td className="progress-cell">
        <div className="progress-copy">
          <span>{formatNumber(order.packedKg)} kg packed</span>
          <strong>{Math.round(order.progress)}%</strong>
        </div>
        <div className="progress-track">
          <span style={{ width: `${order.progress}%` }} />
        </div>
      </td>
      <td>
        <span className={`status-pill ${statusClass}`}>{order.status}</span>
      </td>
      <td className="due-copy">
        <strong>{order.due}</strong>
        <small>{order.lastHandover}</small>
      </td>
      <td>
        <button className="text-button compact" onClick={onOpen}>
          Details <ArrowRight />
        </button>
      </td>
    </tr>
  );
}

function ReadinessBadge({
  ready,
  label,
  neutral = false,
}: {
  ready: boolean;
  label: string;
  neutral?: boolean;
}) {
  return (
    <span
      className={`readiness-badge ${neutral ? "neutral" : ready ? "ready" : "shortage"}`}
    >
      {ready || neutral ? <CheckCircle2 /> : <AlertTriangle />}
      {label}
    </span>
  );
}

function JobOrderDetails({
  order,
  onClose,
  canManage,
  options,
  operationalOptions,
  canRunProduction,
}: {
  order: JobOrder;
  onClose: () => void;
  canManage: boolean;
  options: JobOrderActionOptions;
  operationalOptions: InventoryActionOptions;
  canRunProduction: boolean;
}) {
  const assignedQc =
    options.qcUsers.find((option) => option.label.startsWith(order.qc))?.value ??
    "";
  const assignedShift =
    order.shift === "Not started" ? options.shifts[0]?.value ?? "" : order.shift;
  return (
    <div className="drawer-backdrop" role="presentation" onMouseDown={onClose}>
      <aside
        className="job-detail-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="job-detail-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="drawer-header">
          <div>
            <p className="eyebrow">Job order details</p>
            <h2 id="job-detail-title">{order.number}</h2>
            <p>{order.product} · {order.customer}</p>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close details">
            <X />
          </button>
        </div>

        <div className="drawer-status-row">
          <span className={`priority ${order.priority.toLowerCase()}`}>
            <i />
            {order.priority}
          </span>
          <span className={`status-pill ${order.status.toLowerCase().replaceAll(" ", "-")}`}>
            {order.status}
          </span>
          <span className="drawer-due">Due {order.due}</span>
        </div>

        {canManage && (
          <div className="drawer-actions">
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
                qc_email: options.qcUsers,
                shift: options.shifts,
              }}
              hiddenFields={["order"]}
              help={`Assign an active QC operator and shift to ${order.number}.`}
              submitLabel="Assign"
            />
            <ModuleActionButton
              section="job-orders"
              action="status"
              label="Change status"
              initialValues={{
                order: order.number,
                status: order.status.replaceAll(" ", "_").toUpperCase(),
              }}
              options={{
                status: [
                  { value: "DRAFT", label: "Draft" },
                  { value: "AWAITING_STOCK", label: "Awaiting Stock" },
                  { value: "READY_FOR_PRODUCTION", label: "Ready for Production" },
                  { value: "IN_PROGRESS", label: "In Progress" },
                  { value: "QC_PENDING", label: "QC Pending" },
                  { value: "ON_HOLD", label: "On Hold" },
                  { value: "CANCELLED", label: "Cancelled" },
                ],
              }}
              hiddenFields={["order"]}
              help="Completed status is controlled by final QC sign-off to preserve inventory reconciliation."
              submitLabel="Update status"
            />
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
                product: options.products,
                priority: ["Low", "Normal", "High", "Urgent"].map((value) => ({
                  value,
                  label: value,
                })),
              }}
              hiddenFields={["order"]}
              help={`Edit the planning fields of ${order.number}. Current values are prefilled.`}
              submitLabel="Save order"
            />
          </div>
        )}
        {order.status === "Completed" && (
          <div className="drawer-actions">
            <PalletLabelButton order={order} />
          </div>
        )}

        {canRunProduction && (
          <section className="drawer-section drawer-shift-actions">
            <div className="drawer-section-heading">
              <h3>Shift actions</h3>
              <span className="status-pill">
                {order.currentSessionOpen ? "Session open" : "Ready to start"}
              </span>
            </div>
            {!order.currentSessionOpen &&
              ["Ready for Production", "In Progress"].includes(order.status) && (
                <ModuleActionButton
                  section="production"
                  action="start"
                  label="Start production"
                  initialValues={{
                    order: order.number,
                    shift: assignedShift,
                  }}
                  options={{ shift: operationalOptions.shifts }}
                  hiddenFields={["order"]}
                  help={`Start a new shift for ${order.number}. The signed-in QC operator will own this session.`}
                  submitLabel="Start production"
                />
              )}
            {order.currentSessionOpen && order.currentSessionNumber && (
              <>
                <ModuleActionButton
                  section="production"
                  action="record"
                  label="Record output"
                  initialValues={{
                    session: order.currentSessionNumber,
                    waste: 0,
                    waste_category: "Spillage",
                    boxes: 0,
                    pallets: 0,
                  }}
                  options={{
                    container: [],
                    waste_category: [
                      { value: "Spillage", label: "Spillage" },
                      { value: "Damaged product", label: "Damaged product" },
                      { value: "Handling loss", label: "Handling loss" },
                      { value: "Processing loss", label: "Processing loss" },
                      { value: "Contamination", label: "Contamination" },
                      { value: "Rejected product", label: "Rejected product" },
                      { value: "Weighing discrepancy", label: "Weighing discrepancy" },
                      { value: "Other", label: "Other" },
                    ],
                  }}
                  dependentOptions={{
                    field: "container",
                    dependsOn: "session",
                    values: operationalOptions.sessionContainers,
                  }}
                  hiddenFields={["session"]}
                  help={`Record production for ${order.currentSessionNumber}. Packed and remaining weights update inventory atomically.`}
                  submitLabel="Record output"
                />
                <ModuleActionButton
                  section="quality-control"
                  action="handover"
                  label="Submit shift handover"
                  initialValues={{ reference: order.currentSessionNumber }}
                  hiddenFields={["reference"]}
                  help={`Close and sign ${order.currentSessionNumber}. This does not complete ${order.number} unless final QC is later approved.`}
                  submitLabel="Sign handover"
                />
              </>
            )}
            {!order.currentSessionOpen &&
              !["Ready for Production", "In Progress"].includes(order.status) && (
                <p className="empty-detail">
                  This order is not currently eligible for a new production session.
                </p>
              )}
          </section>
        )}

        <section className="drawer-section">
          <h3>People and shift</h3>
          <div className="operator-summary">
            <span>
              <UserRound />
            </span>
            <div>
              <strong>{order.qc}</strong>
              <small>{order.shift} · Last handover: {order.lastHandover}</small>
            </div>
          </div>
        </section>

        <section className="drawer-section">
          <div className="drawer-section-heading">
            <h3>Production output</h3>
            <strong>{Math.round(order.progress)}%</strong>
          </div>
          <div className="progress-track detail-progress">
            <span style={{ width: `${order.progress}%` }} />
          </div>
          <div className="detail-metrics">
            <div><span>Required</span><strong>{formatNumber(order.requiredKg)} kg</strong></div>
            <div><span>Packed</span><strong>{formatNumber(order.packedKg)} kg</strong></div>
            <div><span>Remaining</span><strong>{formatNumber(order.remainingKg)} kg</strong></div>
            <div><span>Output</span><strong>{order.boxes} boxes · {order.pallets} pallets</strong></div>
          </div>
        </section>

        <section className="drawer-section">
          <div className="drawer-section-heading">
            <h3>Raw product availability</h3>
            <ReadinessBadge
              ready={order.productReady}
              label={order.productReady ? "Enough product" : "Shortage"}
            />
          </div>
          <div className="availability-list">
            <div><span>Physical product on hand</span><strong>{formatNumber(order.productOnHandKg)} kg</strong></div>
            <div><span>Reserved for this order</span><strong>{formatNumber(order.productReservedKg)} kg</strong></div>
            <div><span>Reserved for other orders</span><strong>{formatNumber(order.productReservedOtherKg)} kg</strong></div>
            <div>
              <span>{order.productReady ? "Available above remaining need" : "Remaining stock shortfall"}</span>
              <strong className={order.productReady ? "positive-text" : "danger-text"}>
                {formatNumber(order.productReady ? order.productSurplusKg : Math.max(0, order.remainingKg - order.productOnHandKg + order.productReservedOtherKg))} kg
              </strong>
            </div>
          </div>
        </section>

        <section className="drawer-section">
          <div className="drawer-section-heading">
            <h3>Packaging availability</h3>
            <ReadinessBadge
              ready={order.packagingStatus === "Ready"}
              neutral={order.packagingStatus === "Not configured"}
              label={order.packagingStatus}
            />
          </div>
          {order.packagingRequirements.length ? (
            <div className="packaging-readiness-list">
              {order.packagingRequirements.map((material) => (
                <div key={material.materialId}>
                  <span className="material-icon"><Package /></span>
                  <div>
                    <strong>{material.name}</strong>
                    <small>{material.sku} · {formatNumber(material.available)} available · {formatNumber(material.reserved)} reserved</small>
                  </div>
                  <div className="material-required">
                    <strong>{formatNumber(material.required)} required</strong>
                    <small className={material.shortage > 0 ? "danger-text" : "positive-text"}>
                      {material.shortage > 0 ? `${formatNumber(material.shortage)} short` : "Sufficient"}
                    </small>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="empty-detail">
              No mandatory packaging requirements are configured for this order.
            </p>
          )}
        </section>

        <section className="drawer-section">
          <h3>Production by shift</h3>
          {order.shiftSummary.length ? (
            <div className="job-shift-list">
              {order.shiftSummary.map((shift) => (
                <div key={shift.name}>
                  <div>
                    <strong>{shift.name}</strong>
                    <small>{shift.qcOperators.join(", ") || "QC not assigned"} · {shift.sessionCount} session{shift.sessionCount === 1 ? "" : "s"}</small>
                  </div>
                  <span>{formatNumber(shift.packedKg)} kg</span>
                  <small>{shift.boxes} boxes · {shift.pallets} pallets · {formatNumber(shift.wasteKg)} kg waste</small>
                </div>
              ))}
            </div>
          ) : (
            <p className="empty-detail">No production shifts have been recorded yet.</p>
          )}
        </section>
      </aside>
    </div>
  );
}

function Activity({
  title,
  detail,
  time,
}: {
  title: string;
  detail: string;
  time: string;
}) {
  return (
    <div className="activity-item">
      <i className="activity-dot" />
      <div className="activity-copy">
        <strong>{title}</strong>
        <small>{detail}</small>
      </div>
      <span className="activity-time">{time}</span>
    </div>
  );
}

function formatNumber(value: number): string {
  return new Intl.NumberFormat("en-NZ", {
    maximumFractionDigits: 1,
  }).format(value);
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
