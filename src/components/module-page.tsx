import Link from "next/link";
import { ArrowRight, Download, SlidersHorizontal } from "lucide-react";
import type { ModuleConfig } from "@/lib/module-catalog";
import { ModuleActionButton } from "@/components/module-action-button";
import { ModuleRecords } from "@/components/module-records";
import type { UserRole } from "@/lib/access";
import type { JobOrder } from "@/lib/types";
import type { JobOrderActionOptions } from "@/lib/data/job-order-actions";
import type { InventoryActionOptions } from "@/lib/data/inventory-actions";
import { BulkImportButton } from "@/components/bulk-import-button";

export function ModulePage({
  config,
  roles,
  jobOrderOptions,
  jobOrders,
  inventoryOptions,
}: {
  config: ModuleConfig;
  roles: UserRole[];
  jobOrderOptions: JobOrderActionOptions | null;
  jobOrders: JobOrder[];
  inventoryOptions: InventoryActionOptions | null;
}) {
  const isAdmin = roles.includes("ADMIN");
  const isWarehouse = roles.includes("WAREHOUSE");
  const isQc = roles.includes("QC");
  const isTeamLeader = roles.includes("TEAM_LEADER");
  const priorityOptions = ["Low", "Normal", "High", "Urgent"].map((value) => ({
    value,
    label: value,
  }));
  return (
    <div>
      <div className="page-heading">
        <div>
          <p className="eyebrow">{config.eyebrow}</p>
          <h1>{config.title}</h1>
          <p>{config.description}</p>
        </div>
        <div className="heading-actions">
          <Link
            href={`/api/reports?section=${config.slug}`}
            prefetch={false}
            className="button"
          >
            <Download />
            Export
          </Link>
          {config.slug === "production" ? (
            isAdmin || isQc ? (
              <>
                <ModuleActionButton
                  section={config.slug}
                  action="start"
                  label={config.primaryAction}
                  options={{
                    order: inventoryOptions?.productionOrders ?? [],
                    shift: inventoryOptions?.shifts ?? [],
                  }}
                  initialValues={{
                    shift: inventoryOptions?.shifts[0]?.value ?? "",
                  }}
                  help="Select a released job order and shift. The session will use the signed-in QC operator."
                  submitLabel="Start session"
                />
                <ModuleActionButton
                  section={config.slug}
                  action="record"
                  label="Record output"
                  options={{
                    session: inventoryOptions?.openSessions ?? [],
                    container: inventoryOptions?.containers ?? [],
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
                  initialValues={{
                    waste: 0,
                    waste_category: "Spillage",
                    boxes: 0,
                    pallets: 0,
                  }}
                  dependentOptions={{
                    field: "container",
                    dependsOn: "session",
                    values: inventoryOptions?.sessionContainers ?? {},
                  }}
                  help="Choose an open session and container, then enter the packed, waste and actual remaining weights. No JSON is required."
                  submitLabel="Record output"
                />
              </>
            ) : null
          ) : config.slug === "inventory" ? (
            <>
              {(isAdmin || isWarehouse) && (
                <>
                <ModuleActionButton
                  section={config.slug}
                  action="receive"
                  label="Receive container"
                  options={{
                    product: inventoryOptions?.products ?? [],
                    bay: inventoryOptions?.bays ?? [],
                    container_type: inventoryOptions?.containerTypes ?? [],
                  }}
                  initialValues={{
                    container: "",
                    container_type: inventoryOptions?.containerTypes[0]?.value ?? "",
                    bay: inventoryOptions?.bays[0]?.value ?? "",
                  }}
                  help="Register one physical container with its product, bay and actual received weight."
                  submitLabel="Receive stock"
                />
                <BulkImportButton section="inventory" />
                </>
              )}
              {(isAdmin || isWarehouse || isQc) && (
                <details className="action-menu">
                  <summary className="button">
                    More actions
                  </summary>
                  <div className="action-menu-popover">
                  {(isAdmin || isWarehouse) && (
                    <>
                  <ModuleActionButton
                    section={config.slug}
                    action="reserve"
                    label="Reserve stock"
                    options={{
                      container: inventoryOptions?.containers ?? [],
                      order: inventoryOptions?.openOrders ?? [],
                    }}
                    help="Choose the physical container and open job order. Reservation conflicts are checked atomically."
                    submitLabel="Reserve stock"
                  />
                  <ModuleActionButton
                    section={config.slug}
                    action="return"
                    label="Return stock"
                    options={{ container: inventoryOptions?.containers ?? [] }}
                    help="Return unused product to the selected container and record an audited stock return."
                    submitLabel="Return stock"
                  />
                    </>
                  )}
                  {(isAdmin || isWarehouse || isQc) && (
                <ModuleActionButton
                  section={config.slug}
                  action="repack"
                  label="Repack container"
                  options={{
                    container: inventoryOptions?.containers ?? [],
                    bay: inventoryOptions?.bays ?? [],
                  }}
                  help="Select the source container and destination bay, then enter each new box weight separated by commas."
                  submitLabel="Repack container"
                />
                  )}
                  {isAdmin && (
                    <>
                  <ModuleActionButton
                    section={config.slug}
                    action="adjust"
                    label="Adjust stock"
                    options={{ container: inventoryOptions?.containers ?? [] }}
                    help="Enter the corrected physical remaining weight. The adjustment is permanently audited."
                    submitLabel="Post adjustment"
                  />
                  <ModuleActionButton
                    section={config.slug}
                    action="write-off"
                    label="Write off stock"
                    options={{ container: inventoryOptions?.containers ?? [] }}
                    help="Write off approved damaged or unusable stock. A reason is required."
                    submitLabel="Write off stock"
                  />
                    </>
                  )}
                  </div>
                </details>
              )}
            </>
          ) : config.slug === "job-orders" ? (
            <>
              {isAdmin && (
                <>
                  <ModuleActionButton
                    section={config.slug}
                    action="create"
                    label={config.primaryAction}
                    options={{
                      product: jobOrderOptions?.products ?? [],
                      priority: priorityOptions,
                    }}
                    initialValues={{
                      priority: "Normal",
                      weight_per_box: 10,
                      boxes_per_pallet: 32,
                      packaging: "[]",
                    }}
                    help="Create the order, then use the row actions to assign QC and release stock."
                    submitLabel="Create job order"
                  />
                  <BulkImportButton section="job-orders" />
                </>
              )}
            </>
          ) : config.slug === "packaging" ? (
            (isAdmin || isWarehouse) ? (
              <>
                <ModuleActionButton section={config.slug} action="receive" label={config.primaryAction} />
                <ModuleActionButton section={config.slug} action="consume" label="Consume stock" />
                <ModuleActionButton section={config.slug} action="issue" label="Issue stock" />
                <ModuleActionButton section={config.slug} action="adjust" label="Adjust stock" />
              </>
            ) : null
          ) : config.slug === "quality-control" ? (
            <div className="qc-action-summary">
              {(isAdmin || isQc) &&
                (inventoryOptions?.openSessions.length ?? 0) > 0 && (
                <ModuleActionButton
                  section={config.slug}
                  action="handover"
                  label="Submit shift handover"
                  options={{ reference: inventoryOptions?.openSessions ?? [] }}
                  initialValues={{
                    reference: inventoryOptions?.openSessions[0]?.value ?? "",
                  }}
                  help="Close and sign one open production session before the order moves to final QC."
                  submitLabel="Sign shift handover"
                />
              )}
              <details className="action-menu">
                <summary className="button primary">More QC actions</summary>
                <div className="action-menu-popover">
                  {(isAdmin || isQc) &&
                    (inventoryOptions?.qcPendingOrders.length ?? 0) > 0 && (
                    <ModuleActionButton
                      section={config.slug}
                      action="final"
                      label="Final QC"
                      options={{ reference: inventoryOptions?.qcPendingOrders ?? [] }}
                      help="Complete final QC only for an eligible handover-complete order with resolved variances."
                      submitLabel="Complete final QC"
                    />
                  )}
                  {(isAdmin || isTeamLeader) &&
                    (inventoryOptions?.pendingVariances.length ?? 0) > 0 && (
                <ModuleActionButton
                  section={config.slug}
                  action="review-variance"
                  label="Review variance"
                  options={{
                    variance_id: inventoryOptions?.pendingVariances ?? [],
                    decision: [
                      { value: "APPROVED", label: "Approved" },
                      { value: "REJECTED", label: "Rejected" },
                    ],
                  }}
                  initialValues={{ decision: "APPROVED" }}
                  help="Review an unexplained weight variance before final QC can be completed."
                  submitLabel="Record review"
                />
                  )}
                  {(isAdmin || isQc) &&
                    (inventoryOptions?.signedHandovers.length ?? 0) > 0 && (
                    <ModuleActionButton
                      section={config.slug}
                      action="correct"
                      label="Correct shift handover"
                      options={{ reference: inventoryOptions?.signedHandovers ?? [] }}
                      initialValues={{ correction_type: "SHIFT_HANDOVER" }}
                      hiddenFields={["correction_type"]}
                      help="Select an existing signed handover. The original remains unchanged and the correction is recorded separately."
                      submitLabel="Record correction"
                    />
                  )}
                  {(isAdmin || isQc) &&
                    (inventoryOptions?.signedFinalOrders.length ?? 0) > 0 && (
                    <ModuleActionButton
                      section={config.slug}
                      action="correct"
                      label="Correct final sign-off"
                      options={{ reference: inventoryOptions?.signedFinalOrders ?? [] }}
                      initialValues={{ correction_type: "FINAL_SIGNOFF" }}
                      hiddenFields={["correction_type"]}
                      help="Select an existing completed final sign-off and explain the requested correction."
                      submitLabel="Record correction"
                    />
                  )}
                  {(isAdmin || isQc) &&
                    (inventoryOptions?.varianceRecords.length ?? 0) > 0 && (
                    <ModuleActionButton
                      section={config.slug}
                      action="correct"
                      label="Correct variance record"
                      options={{ reference: inventoryOptions?.varianceRecords ?? [] }}
                      initialValues={{ correction_type: "VARIANCE" }}
                      hiddenFields={["correction_type"]}
                      help="Select an existing variance record and record an audited correction note."
                      submitLabel="Record correction"
                    />
                  )}
                </div>
              </details>
            </div>
          ) : config.slug === "users" ? (
            isAdmin ? (
              <>
                <ModuleActionButton section={config.slug} action="invite" label={config.primaryAction} />
                <ModuleActionButton section={config.slug} action="assign-role" label="Assign role" />
                <ModuleActionButton section={config.slug} action="deactivate" label="Deactivate user" />
              </>
            ) : null
          ) : config.slug === "settings" ? (
            isAdmin ? (
              <div className="settings-actions">
                <ModuleActionButton section={config.slug} action="save" label={config.primaryAction} />
                <details className="action-menu settings-add-menu">
                  <summary className="button primary">Add configuration</summary>
                  <div className="action-menu-popover">
                    <ModuleActionButton section="master-data" action="product" label="Product" />
                    <ModuleActionButton section="master-data" action="category" label="Product category" />
                    <ModuleActionButton section="master-data" action="bay" label="Warehouse bay" />
                    <ModuleActionButton section="master-data" action="container-type" label="Container type" />
                    <ModuleActionButton section="master-data" action="packaging-material" label="Packaging material" />
                    <ModuleActionButton section="master-data" action="shift" label="Production shift" />
                    <ModuleActionButton section="master-data" action="waste-category" label="Waste category" />
                  </div>
                </details>
                <ModuleActionButton section="master-data" action="update" label="Edit or deactivate" />
              </div>
            ) : null
          ) : config.slug === "reports" ? (
            <Link
              href="/api/reports?report=inventory-movements&format=xlsx"
              prefetch={false}
              className="button primary"
            >
              <Download /> Quick Excel export
            </Link>
          ) : config.slug === "warehouse" ? (
            (isAdmin || isWarehouse) ? (
              <ModuleActionButton
                section={config.slug}
                label={config.primaryAction}
                options={{
                  container: inventoryOptions?.containers ?? [],
                  bay: inventoryOptions?.bays ?? [],
                }}
                help="Select an existing container and its destination bay. The movement ledger keeps the old and new locations."
                submitLabel="Move container"
              />
            ) : null
          ) : null}
        </div>
      </div>

      <section className="metrics-grid">
        {config.metrics.map((metric) => (
          <article className="metric-card" key={metric.label}>
            <div className="metric-top">
              <span className="metric-label">{metric.label}</span>
              <span className="metric-icon">
                <SlidersHorizontal />
              </span>
            </div>
            <div className="metric-value">
              <strong>{metric.value}</strong>
            </div>
            <div className="metric-foot">{metric.note}</div>
          </article>
        ))}
      </section>

      {config.slug === "reports" && (
        <section className="panel report-filters">
          <div className="panel-header">
            <div>
              <h2>Build and download a report</h2>
              <p>Choose a report, optional filters, then download CSV or Excel.</p>
            </div>
          </div>
          <form action="/api/reports" method="get">
            <label>
              Report
              <select name="report" defaultValue="inventory-movements">
                <optgroup label="Inventory">
                  <option value="stock-by-product">Stock by product</option>
                  <option value="stock-by-bay">Stock by bay</option>
                  <option value="stock-by-container">Stock by container</option>
                  <option value="batch-traceability">Batch traceability</option>
                  <option value="inventory-movements">Inventory movements</option>
                  <option value="repacking-history">Repacking history</option>
                  <option value="empty-containers">Empty containers</option>
                  <option value="stock-adjustments">Stock adjustments</option>
                  <option value="stock-discrepancies">Stock discrepancies</option>
                </optgroup>
                <optgroup label="Production and QC">
                  <option value="production-daily">Daily production</option>
                  <option value="production-by-job">Production by job</option>
                  <option value="production-by-shift">Production by shift</option>
                  <option value="production-by-qc">Production by QC</option>
                  <option value="outstanding-orders">Outstanding orders</option>
                  <option value="completed-orders">Completed orders</option>
                  <option value="shift-handovers">Shift handovers</option>
                  <option value="final-qc-signoffs">Final QC sign-offs</option>
                </optgroup>
                <optgroup label="Waste and packaging">
                  <option value="waste-report">Waste details</option>
                  <option value="variance-report">Weight variances</option>
                  <option value="variance-approvals">Variance approvals</option>
                  <option value="packaging-stock">Packaging stock</option>
                  <option value="low-stock-packaging">Low-stock packaging</option>
                  <option value="packaging-received">Packaging received</option>
                  <option value="packaging-consumption">Packaging consumption</option>
                </optgroup>
              </select>
            </label>
            <label>
              Format
              <select name="format" defaultValue="xlsx">
                <option value="xlsx">Excel (.xlsx)</option>
                <option value="csv">CSV (.csv)</option>
              </select>
            </label>
            <label>
              From
              <input type="date" name="from" />
            </label>
            <label>
              To
              <input type="date" name="to" />
            </label>
            <label>
              Search
              <input name="search" placeholder="Product, batch, user or order" />
            </label>
            <button className="button primary report-download-button" type="submit">
              <Download />
              <span>Build &amp; download report</span>
            </button>
          </form>
        </section>
      )}

      <section className="module-grid">
        <ModuleRecords
          config={config}
          isAdmin={isAdmin}
          canEditInventory={isAdmin || isWarehouse}
          canCorrectQc={isAdmin || isQc}
          jobOrders={jobOrders}
          jobOrderOptions={jobOrderOptions}
          inventoryOptions={inventoryOptions}
        />

        <aside className="module-aside">
          <section className="panel module-control">
            <p className="eyebrow">Business control</p>
            <h2>Audit-safe by design</h2>
            <p>{config.notice}</p>
            <div className="control-check">
              <span>01</span>
              <div>
                <strong>Authorize</strong>
                <small>Role and RLS permission check</small>
              </div>
            </div>
            <div className="control-check">
              <span>02</span>
              <div>
                <strong>Validate</strong>
                <small>Business rules and stock availability</small>
              </div>
            </div>
            <div className="control-check">
              <span>03</span>
              <div>
                <strong>Commit</strong>
                <small>Atomic transaction with audit entry</small>
              </div>
            </div>
          </section>
          <section className="panel module-help">
            <h2>Next workflow</h2>
            <p>Review the connected workflow before making production changes.</p>
            <Link href="/quality-control" className="text-button">
              Open QC controls <ArrowRight />
            </Link>
          </section>
        </aside>
      </section>
    </div>
  );
}
