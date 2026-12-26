"use client";

import { Search, X } from "lucide-react";
import { useState } from "react";
import type { ModuleConfig } from "@/lib/module-catalog";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { JobOrder } from "@/lib/types";
import type { JobOrderActionOptions } from "@/lib/data/job-order-actions";
import { ModuleActionButton } from "@/components/module-action-button";
import { PalletLabelButton } from "@/components/pallet-label-button";
import type { InventoryActionOptions } from "@/lib/data/inventory-actions";

export function ModuleRecords({
  config,
  isAdmin = false,
  canEditInventory = false,
  canCorrectQc = false,
  jobOrders = [],
  jobOrderOptions = null,
  inventoryOptions = null,
}: {
  config: ModuleConfig;
  isAdmin?: boolean;
  canEditInventory?: boolean;
  canCorrectQc?: boolean;
  jobOrders?: JobOrder[];
  jobOrderOptions?: JobOrderActionOptions | null;
  inventoryOptions?: InventoryActionOptions | null;
}) {
  const router = useRouter();
  const [search, setSearch] = useState(config.query?.search ?? "");
  const [status, setStatus] = useState(
    config.slug === "inventory"
      ? "active"
      : config.slug === "quality-control"
        ? config.query?.filter && config.query.filter !== "all"
          ? config.query.filter
          : "attention"
        : "all",
  );
  const [bay, setBay] = useState("all");
  const [containerType, setContainerType] = useState("all");
  const productFilter = ["inventory", "warehouse"].includes(config.slug);
  const qcFilter = config.slug === "quality-control";
  const serverFiltered = ["reports", "settings"].includes(config.slug);
  const productIndex = config.columns.indexOf("Product");
  const statusIndex = config.columns.indexOf("Status");
  const bayIndex = config.columns.indexOf("Bay");
  const containerTypeIndex = config.columns.indexOf("Type");
  const [product, setProduct] = useState("all");
  const statusOptions = productFilter
    ? uniqueColumnValues(config.rows, statusIndex)
    : [];
  const productOptions = productFilter
    ? uniqueColumnValues(config.rows, productIndex)
    : [];
  const bayOptions = productFilter
    ? uniqueColumnValues(config.rows, bayIndex)
    : [];
  const containerTypeOptions = productFilter
    ? uniqueColumnValues(config.rows, containerTypeIndex)
    : [];
  const needle = search.trim().toLowerCase();
  const filteredRows = config.rows.filter((row) => {
      const matchesSearch =
        serverFiltered ||
        !needle ||
        row.some((cell) => cell.toLowerCase().includes(needle));
      const matchesStatus =
        (!productFilter && !qcFilter) ||
        status === "all" ||
        (qcFilter && status === "attention" ? row[statusIndex] !== "Signed" : status === "active" ? row[statusIndex] !== "Empty" : row[statusIndex] === status);
      const matchesProduct =
        !productFilter || product === "all" || row[productIndex] === product;
      const matchesBay =
        !productFilter || bay === "all" || row[bayIndex] === bay;
      const matchesType =
        !productFilter ||
        containerType === "all" ||
        row[containerTypeIndex] === containerType;
      return matchesSearch && matchesStatus && matchesProduct && matchesBay && matchesType;
    });
  const pagination = config.pagination;
  const pageCount = Math.max(
    1,
    Math.ceil((pagination?.total ?? filteredRows.length) /
      (pagination?.pageSize ?? 1)),
  );
  const currentPage = pagination?.page ?? 1;
  const pageRows = pagination ? filteredRows : filteredRows.slice(0, 25);
  const firstVisible =
    (pagination?.total ?? filteredRows.length) === 0
      ? 0
      : (currentPage - 1) * (pagination?.pageSize ?? 25) + 1;
  const lastVisible = Math.min(
    currentPage * (pagination?.pageSize ?? 25),
    pagination?.total ?? filteredRows.length,
  );
  const filtersActive =
    Boolean(search) ||
    (productFilter &&
      (status !== "active" ||
        product !== "all" ||
        bay !== "all" ||
        containerType !== "all")) ||
    (qcFilter && status !== "attention") ||
    (serverFiltered && (config.query?.filter ?? "all") !== "all");

  return (
    <div className="panel module-table-panel">
      <div className="panel-header">
        <div>
          <h2>Current records</h2>
          <p>
            {config.dataSource === "postgres" || config.dataSource === "supabase"
              ? config.dataSource === "supabase"
                ? "Live Supabase records"
                : "Live Postgres records"
              : "Visual seed fallback — connect a database for live records"}
          </p>
        </div>
        <span className="record-count">
          {pagination?.total ?? filteredRows.length} records
        </span>
      </div>
      <div className="table-toolbar">
        {serverFiltered ? (
          <form
            className="module-server-filters"
            method="get"
            action={`/${config.slug}`}
          >
            <label className="search-control">
              <Search />
              <input
                name="q"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder={`Search ${config.title.toLowerCase()}`}
                aria-label={`Search ${config.title}`}
              />
            </label>
            <label>
              <span>{config.slug === "reports" ? "Category" : "Entity"}</span>
              <select
                name="filter"
                defaultValue={config.query?.filter ?? "all"}
              >
                <option value="all">
                  {config.slug === "reports"
                    ? "All categories"
                    : "All entities"}
                </option>
                {(config.slug === "reports"
                  ? ["Inventory", "Production", "Quality control", "Packaging"]
                  : [
                      ["setting", "Settings"],
                      ["bay", "Warehouse bays"],
                      ["product", "Products"],
                      ["container-type", "Container types"],
                      ["packaging-material", "Packaging materials"],
                    ]
                ).map((option) =>
                  Array.isArray(option) ? (
                    <option key={option[0]} value={option[0]}>
                      {option[1]}
                    </option>
                  ) : (
                    <option key={option} value={option}>
                      {option}
                    </option>
                  ),
                )}
              </select>
            </label>
            <button className="button" type="submit">
              Apply
            </button>
            {filtersActive && (
              <Link className="button clear-filters" href={`/${config.slug}`}>
                <X /> Reset
              </Link>
            )}
          </form>
        ) : (
          <label className="search-control">
            <Search />
            <input
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
              }}
              placeholder={`Search ${config.title.toLowerCase()}`}
              aria-label={`Search ${config.title}`}
            />
          </label>
        )}
        {!serverFiltered && (productFilter || qcFilter) ? (
          <div
            className={`module-inline-filters${qcFilter ? " qc-filter-bar" : ""}`}
          >
            <label>
              <span>Status</span>
              <select
                value={status}
                onChange={(event) => {
                  const nextStatus = event.target.value;
                  setStatus(nextStatus);
                  if (qcFilter) {
                    const params = new URLSearchParams();
                    if (nextStatus !== "attention") {
                      params.set("filter", nextStatus);
                    }
                    router.push(
                      params.size
                        ? `/${config.slug}?${params.toString()}`
                        : `/${config.slug}`,
                    );
                  }
                }}
              >
                {qcFilter ? (
                  <>
                    <option value="attention">Needs attention (default)</option>
                    <option value="Review">Review</option>
                    <option value="Signed">Signed</option>
                    <option value="all">All records</option>
                  </>
                ) : (
                  <>
                    <option value="active">Active stock (default)</option>
                    <option value="all">All statuses</option>
                    {statusOptions.map((value) => (
                      <option key={value} value={value}>{value}</option>
                    ))}
                  </>
                )}
              </select>
            </label>
            {qcFilter && status === "attention" && (
              <span className="qc-attention-badge">
                Needs attention
                <small>Unsigned and pending review</small>
              </span>
            )}
            {productFilter && (
              <>
                <label>
                  <span>Product</span>
                  <select
                    value={product}
                    onChange={(event) => {
                      setProduct(event.target.value);
                    }}
                  >
                    <option value="all">All products</option>
                    {productOptions.map((value) => (
                      <option key={value} value={value}>{value}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Bay</span>
                  <select
                    value={bay}
                    onChange={(event) => {
                      setBay(event.target.value);
                    }}
                  >
                    <option value="all">All bays</option>
                    {bayOptions.map((value) => (
                      <option key={value} value={value}>{value}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span>Type</span>
                  <select
                    value={containerType}
                    onChange={(event) => {
                      setContainerType(event.target.value);
                    }}
                  >
                    <option value="all">All types</option>
                    {containerTypeOptions.map((value) => (
                      <option key={value} value={value}>{value}</option>
                    ))}
                  </select>
                </label>
              </>
            )}
            {filtersActive && (
              <button
                className="button clear-filters"
                type="button"
                onClick={() => {
                  setSearch("");
                  setStatus(qcFilter ? "attention" : "active");
                  setProduct("all");
                  setBay("all");
                  setContainerType("all");
                }}
              >
                <X /> Reset
              </button>
            )}
          </div>
        ) : !serverFiltered ? (
          <span className="button filter-summary">All records</span>
        ) : null}
      </div>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              {config.columns.map((column) => (
                <th key={column}>{column}</th>
              ))}
              {config.slug === "job-orders" && <th>Actions</th>}
              {canEditInventory && config.slug === "inventory" && <th>Actions</th>}
              {canCorrectQc && config.slug === "quality-control" && <th>Actions</th>}
            </tr>
          </thead>
          <tbody>
            {pageRows.map((row) => (
              <tr key={row.join("-")}>
                {row.map((cell, index) => (
                  <td key={`${cell}-${index}`}>
                    {index === 0 && config.slug === "job-orders" ? (
                      <Link
                        className="record-link"
                        prefetch={false}
                        href={`/job-orders/${encodeURIComponent(cell)}`}
                      >
                        {cell}
                      </Link>
                    ) : index === 0 && config.slug === "quality-control" ? (
                      <Link
                        className="record-link"
                        href={`/quality-control/${encodeURIComponent(cell)}`}
                      >
                        {cell}
                      </Link>
                    ) : index === 0 ? (
                      <strong>{cell}</strong>
                    ) : (
                      cell
                    )}
                  </td>
                ))}
                {config.slug === "job-orders" && (
                  <td className="record-actions">
                    <JobOrderRowActions
                      order={jobOrders.find((item) => item.number === row[0])}
                      options={jobOrderOptions}
                      isAdmin={isAdmin}
                    />
                  </td>
                )}
                {canEditInventory && config.slug === "inventory" && (
                  <td className="record-actions">
                    <ModuleActionButton
                      section="inventory"
                      action="edit"
                      label="Edit"
                      initialValues={{
                        container: row[0],
                        new_container: row[0],
                        notes: "",
                      }}
                      hiddenFields={["container"]}
                      options={{
                        bay: inventoryOptions?.bays ?? [],
                        container_type:
                          inventoryOptions?.containerTypes ?? [],
                      }}
                      help={`Update the identifier or configuration for ${row[0]}. Weight and ledger history remain unchanged.`}
                      submitLabel="Save container"
                    />
                  </td>
                )}
                {canCorrectQc && config.slug === "quality-control" && (
                  <td className="record-actions qc-record-actions">
                    {row[6] === "Signed" ? (
                      <ModuleActionButton
                        section="quality-control"
                        action="correct"
                        label="Add correction"
                        initialValues={{
                          correction_type: "SHIFT_HANDOVER",
                          reference: row[0],
                        }}
                        hiddenFields={["correction_type", "reference"]}
                        help={`The signed handover for ${row[0]} will not be overwritten. Record the reason and requested correction.`}
                        submitLabel="Record correction"
                      />
                    ) : (
                      <span className="muted-copy">Sign handover first</span>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {filteredRows.length === 0 && (
        <div className="empty-state">
          No records match the current search and filters.
        </div>
      )}
      {pagination && filteredRows.length > 0 && (
        <div className="table-pagination" aria-label="Table pagination">
          <span>
            Showing {firstVisible}-{lastVisible} of{" "}
            {pagination?.total ?? filteredRows.length}
          </span>
          <div>
            {pagination && currentPage > 1 ? (
              <Link
                className="button"
                href={pageHref(
                  config,
                  currentPage - 1,
                )}
                prefetch={false}
              >
                Previous
              </Link>
            ) : (
              <button
              className="button"
              type="button"
                disabled
              >
                Previous
              </button>
            )}
            <span>
              Page {currentPage} of {pageCount}
            </span>
            {pagination && currentPage < pageCount ? (
              <Link
                className="button"
                href={pageHref(
                  config,
                  currentPage + 1,
                )}
                prefetch={false}
              >
                Next
              </Link>
            ) : (
              <button
              className="button"
              type="button"
                disabled
              >
                Next
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function pageHref(config: ModuleConfig, page: number): string {
  const params = new URLSearchParams({ page: String(page) });
  if (config.query?.search) params.set("q", config.query.search);
  if (config.query?.filter && config.query.filter !== "all") {
    params.set("filter", config.query.filter);
  }
  return `/${config.slug}?${params.toString()}`;
}

function uniqueColumnValues(rows: string[][], index: number): string[] {
  return [...new Set(rows.map((row) => row[index]).filter(Boolean))].sort();
}

function JobOrderRowActions({
  order,
  options,
  isAdmin,
}: {
  order?: JobOrder;
  options: JobOrderActionOptions | null;
  isAdmin: boolean;
}) {
  if (!order) return null;
  const assignedQc =
    options?.qcUsers.find((option) => option.label.startsWith(order.qc))?.value ??
    "";
  const assignedShift =
    order.shift === "Not started" ? options?.shifts[0]?.value ?? "" : order.shift;
  const priorityOptions = ["Low", "Normal", "High", "Urgent"].map((value) => ({
    value,
    label: value,
  }));
  return (
    <div className="record-action-group">
      <Link
        className="button record-open-button"
        prefetch={false}
        href={`/job-orders/${encodeURIComponent(order.number)}`}
      >
        View details
      </Link>
      {order.status === "Completed" && (
        <PalletLabelButton order={order} compact />
      )}
      {isAdmin &&
        options &&
        order.status !== "Completed" &&
        order.status !== "Cancelled" && (
        <details className="action-menu inline-action-menu">
          <summary className="button">Manage order</summary>
          <div className="action-menu-popover">
      <ModuleActionButton
        section="job-orders"
        action="edit"
        label="Edit"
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
          priority: priorityOptions,
        }}
        hiddenFields={["order"]}
        help={`Edit ${order.number}. The current values are prefilled.`}
        submitLabel="Save order"
      />
      <ModuleActionButton
        section="job-orders"
        action="assign"
        label="Assign"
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
        help={`Choose an active QC operator and shift for ${order.number}.`}
        submitLabel="Assign"
      />
      <ModuleActionButton
        section="job-orders"
        action="status"
        label="Status"
        initialValues={{
          order: order.number,
          status: order.status,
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
        help={`Change the operational status of ${order.number}. Final completion is only allowed through QC sign-off.`}
        submitLabel="Update status"
      />
      {order.status === "Awaiting Stock" && (
        <ModuleActionButton
          section="job-orders"
          action="release"
          label="Release"
          initialValues={{ order: order.number }}
          hiddenFields={["order"]}
          help={`Verify stock and packaging availability before releasing ${order.number}.`}
          submitLabel="Release order"
        />
      )}
          </div>
        </details>
      )}
    </div>
  );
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
