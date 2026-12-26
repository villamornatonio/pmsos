"use client";

import { Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";

type ActionField = {
  name: string;
  label: string;
  type?: string;
  default?: string;
  multiline?: boolean;
  optional?: boolean;
};

type ActionOptions = Record<
  string,
  Array<{ value: string; label: string }>
>;
type DependentOptions = {
  field: string;
  dependsOn: string;
  values: Record<string, Array<{ value: string; label: string }>>;
};

const fieldSets: Record<string, ActionField[]> = {
  "inventory:edit": [
    { name: "container", label: "Current container number" },
    { name: "new_container", label: "New container number" },
    { name: "bay", label: "Bay name or number", optional: true },
    { name: "container_type", label: "Container type", optional: true },
    { name: "notes", label: "Container notes", multiline: true, optional: true },
  ],
  "inventory:receive": [
    { name: "container", label: "Container number" },
    { name: "product", label: "Product name" },
    { name: "bay", label: "Bay name or number" },
    { name: "quantity", label: "Number of boxes / bins", type: "number", default: "1" },
    { name: "weight", label: "Weight per box / bin (kg)", type: "number" },
    { name: "container_type", label: "Container type", default: "Bin" },
  ],
  "inventory:reserve": [
    { name: "container", label: "Container number" },
    { name: "order", label: "Job order number" },
    { name: "reserved_weight", label: "Reserved weight (kg)", type: "number" },
  ],
  "inventory:release-reservation": [
    { name: "reservation_id", label: "Reservation UUID" },
  ],
  "inventory:adjust": [
    { name: "container", label: "Container number" },
    { name: "target_weight", label: "Correct physical weight (kg)", type: "number" },
    { name: "reason", label: "Adjustment reason", default: "Physical stock count correction" },
  ],
  "inventory:return": [
    { name: "container", label: "Container number" },
    { name: "weight", label: "Returned weight (kg)", type: "number" },
    { name: "reason", label: "Return reason", default: "Returned from production" },
  ],
  "inventory:write-off": [
    { name: "container", label: "Container number" },
    { name: "weight", label: "Weight to write off (kg)", type: "number" },
    { name: "reason", label: "Approved write-off reason", default: "Damaged stock disposal" },
  ],
  "inventory:repack": [
    { name: "container", label: "Source container number" },
    { name: "bay", label: "Destination bay" },
    { name: "box_weights", label: "Destination weights (kg, comma separated)" },
    { name: "reason", label: "Reason", default: "Inventory repack" },
  ],
  "job-orders:create": [
    { name: "order", label: "Job order number" },
    { name: "customer", label: "Customer" },
    { name: "product", label: "Product name" },
    { name: "required_weight", label: "Required weight (kg)", type: "number" },
    { name: "priority", label: "Priority", default: "Normal" },
    { name: "weight_per_box", label: "Weight per box (kg)", type: "number", default: "10" },
    { name: "boxes_per_pallet", label: "Boxes per pallet", type: "number", default: "32" },
    { name: "planned_start_at", label: "Planned start", type: "datetime-local" },
    { name: "due_at", label: "Due date", type: "datetime-local" },
    { name: "packaging", label: "Packaging requirements JSON", default: "[]", multiline: true },
    { name: "instructions", label: "Production instructions", multiline: true },
    { name: "notes", label: "Order notes", multiline: true },
  ],
  "job-orders:release": [
    { name: "order", label: "Job order number" },
  ],
  "job-orders:edit": [
    { name: "order", label: "Job order number" },
    { name: "customer", label: "Customer" },
    { name: "product", label: "Product name" },
    { name: "required_weight", label: "Required weight (kg)", type: "number" },
    { name: "priority", label: "Priority", default: "Normal" },
    { name: "planned_start_at", label: "Planned start", type: "datetime-local" },
    { name: "due_at", label: "Due date", type: "datetime-local" },
    { name: "weight_per_box", label: "Weight per box (kg)", type: "number" },
    { name: "boxes_per_pallet", label: "Boxes per pallet", type: "number" },
    { name: "instructions", label: "Production instructions", multiline: true },
    { name: "notes", label: "Order notes", multiline: true },
  ],
  "job-orders:assign": [
    { name: "order", label: "Job order number" },
    { name: "qc_email", label: "QC user email", type: "email" },
    { name: "shift", label: "Assigned shift", default: "Morning" },
  ],
  "job-orders:status": [
    { name: "order", label: "Job order number" },
    { name: "status", label: "New status" },
  ],
  "warehouse:move": [
    { name: "container", label: "Container number" },
    { name: "bay", label: "Destination bay name or number" },
    { name: "reason", label: "Movement reason", default: "Warehouse relocation" },
  ],
  "packaging:receive": [
    { name: "sku", label: "Packaging SKU" },
    { name: "quantity", label: "Quantity received", type: "number" },
    { name: "reason", label: "Receipt reason", default: "Packaging receipt" },
  ],
  "packaging:consume": [
    { name: "sku", label: "Packaging SKU" },
    { name: "quantity", label: "Quantity consumed", type: "number" },
    { name: "reason", label: "Consumption reason", default: "Production consumption" },
  ],
  "packaging:issue": [
    { name: "sku", label: "Packaging SKU" },
    { name: "quantity", label: "Quantity issued", type: "number" },
    { name: "reason", label: "Issue reason", default: "Issued to production" },
  ],
  "packaging:adjust": [
    { name: "sku", label: "Packaging SKU" },
    { name: "quantity", label: "Correct physical quantity", type: "number" },
    { name: "reason", label: "Adjustment reason", default: "Physical stock count correction" },
  ],
  "production:start": [
    { name: "order", label: "Job order number" },
    { name: "shift", label: "Shift name", default: "Day shift" },
    { name: "notes", label: "Session notes" },
  ],
  "production:record": [
    { name: "session", label: "Open session number" },
    { name: "container", label: "Container used" },
    { name: "packed", label: "Total packed weight (kg)", type: "number" },
    { name: "boxes", label: "Boxes completed", type: "number", default: "0" },
    { name: "pallets", label: "Pallets completed", type: "number", default: "0" },
    { name: "waste", label: "Recorded waste (kg)", type: "number", default: "0" },
    { name: "waste_category", label: "Waste category", default: "Spillage" },
    { name: "waste_explanation", label: "Waste explanation", optional: true },
    { name: "remaining", label: "Actual remaining container weight (kg)", type: "number" },
    { name: "variance_explanation", label: "Unexplained variance explanation", optional: true },
    { name: "notes", label: "Production notes", multiline: true },
  ],
  "quality-control:handover": [
    { name: "reference", label: "Open session number" },
    { name: "notes", label: "Handover notes", multiline: true },
  ],
  "quality-control:final": [
    { name: "reference", label: "Job order number" },
    { name: "inspection_result", label: "Inspection result (PASS, FAIL, CONDITIONAL)", default: "PASS" },
    { name: "remaining_accounted", label: "Remaining inventory accounted (true/false)", default: "true" },
    { name: "notes", label: "Final QC notes", multiline: true },
  ],
  "quality-control:review-variance": [
    { name: "variance_id", label: "Variance UUID" },
    { name: "decision", label: "Decision (APPROVED or REJECTED)", default: "APPROVED" },
    { name: "notes", label: "Review notes", multiline: true },
  ],
  "quality-control:correct": [
    { name: "correction_type", label: "Record type" },
    { name: "reference", label: "Signed record reference" },
    { name: "notes", label: "Correction reason and requested changes", multiline: true },
  ],
  "users:invite": [
    { name: "full_name", label: "Full name" },
    { name: "email", label: "Work email", type: "email" },
    { name: "role", label: "Role (ADMIN, WAREHOUSE, QC, TEAM_LEADER)", default: "WAREHOUSE" },
    { name: "password", label: "Temporary local password (10+ characters)", type: "password" },
  ],
  "users:deactivate": [
    { name: "user_id", label: "User UUID" },
  ],
  "users:activate": [
    { name: "user_id", label: "User UUID" },
  ],
  "users:assign-role": [
    { name: "user_id", label: "User UUID" },
    { name: "role", label: "Role", default: "WAREHOUSE" },
  ],
  "settings:save": [
    { name: "key", label: "Setting key" },
    { name: "value", label: "JSON value", default: '{"value": true}' },
    { name: "description", label: "Description" },
  ],
  "master-data:category": [
    { name: "name", label: "Category name" },
    { name: "description", label: "Description" },
  ],
  "master-data:product": [
    { name: "code", label: "Product code" },
    { name: "name", label: "Product name" },
    { name: "category", label: "Category name" },
    { name: "description", label: "Description" },
    { name: "unit", label: "Unit", default: "kg" },
  ],
  "master-data:bay": [
    { name: "bay_number", label: "Bay number" },
    { name: "name", label: "Bay name" },
    { name: "capacity_kg", label: "Capacity (kg)", type: "number" },
    { name: "description", label: "Description" },
  ],
  "master-data:container-type": [
    { name: "name", label: "Container type name" },
    { name: "code", label: "Container type code" },
  ],
  "master-data:packaging-material": [
    { name: "name", label: "Material name" },
    { name: "sku", label: "SKU" },
    { name: "unit", label: "Unit", default: "unit" },
    { name: "minimum_stock", label: "Minimum stock", type: "number", default: "0" },
    { name: "description", label: "Description" },
  ],
  "master-data:shift": [
    { name: "name", label: "Shift name" },
    { name: "start_time", label: "Start time", type: "time" },
    { name: "end_time", label: "End time", type: "time" },
  ],
  "master-data:waste-category": [
    { name: "name", label: "Waste category" },
    { name: "requires_explanation", label: "Require explanation (true/false)", default: "false" },
  ],
  "master-data:update": [
    { name: "entity", label: "Entity (product, category, bay, container-type, packaging-material, shift)" },
    { name: "record_id", label: "Record UUID" },
    { name: "values", label: "Updated values JSON", multiline: true, default: '{"active":false}' },
  ],
};

export function ModuleActionButton({
  section,
  label,
  action,
  initialValues,
  options,
  hiddenFields = [],
  help,
  submitLabel,
  dependentOptions,
}: {
  section: string;
  label: string;
  action?: string;
  initialValues?: Record<string, string | number>;
  options?: ActionOptions;
  hiddenFields?: string[];
  help?: string;
  submitLabel?: string;
  dependentOptions?: DependentOptions;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const actionName = action ?? defaults[section];
  const actionFields = fieldSets[`${section}:${actionName}`];
  const [fieldValues, setFieldValues] = useState<Record<string, string>>(
    Object.fromEntries(
      Object.entries(initialValues ?? {}).map(([key, value]) => [key, String(value)]),
    ),
  );

  if (!actionFields) return null;

  function optionsFor(field: string) {
    if (dependentOptions?.field === field) {
      return (
        dependentOptions.values[fieldValues[dependentOptions.dependsOn] ?? ""] ??
        []
      );
    }
    return options?.[field];
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setError("");
    const values = Object.fromEntries(new FormData(event.currentTarget));

    try {
      const response = await fetch("/api/operations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          section,
          action: actionName,
          ...values,
          operation_key: crypto.randomUUID(),
        }),
      });
      const result = (await response.json()) as { error?: string; message?: string };
      if (!response.ok) throw new Error(result.error ?? "Operation failed.");
      setOpen(false);
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Operation failed.");
    } finally {
      setPending(false);
    }

  }

  return (
    <>
      <button className="button primary" onClick={() => setOpen(true)}>
        <Plus />
        {label}
      </button>
      {open && (
        <div className="dialog-backdrop" role="presentation">
          <form className="action-dialog" onSubmit={submit}>
            <div className="dialog-heading">
              <div>
                <span className="eyebrow">Database transaction</span>
                <h2>{label}</h2>
                {help && <p className="dialog-help">{help}</p>}
              </div>
              <button
                className="icon-button"
                type="button"
                aria-label="Close"
                onClick={() => setOpen(false)}
              >
                <X />
              </button>
            </div>
            <div className="dialog-fields">
              {actionFields.map((field) =>
                hiddenFields.includes(field.name) ? (
                  <input
                    key={field.name}
                    type="hidden"
                    name={field.name}
                    value={
                      initialValues?.[field.name]?.toString() ??
                      field.default ??
                      ""
                    }
                  />
                ) : (
                <label key={field.name}>
                  {field.label}
                  {optionsFor(field.name) ? (
                    <select
                      name={field.name}
                      value={fieldValues[field.name] ?? ""}
                      onChange={(event) => {
                        const value = event.target.value;
                        setFieldValues((current) => ({
                          ...current,
                          [field.name]: value,
                          ...(field.name === dependentOptions?.dependsOn
                            ? { [dependentOptions.field]: "" }
                            : {}),
                        }));
                      }}
                      required={!field.optional}
                    >
                      <option value="" disabled>
                        {optionsFor(field.name)?.length
                          ? `Select ${field.label.toLowerCase()}`
                          : "No matching records available"}
                      </option>
                      {optionsFor(field.name)?.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  ) : field.multiline ? (
                    <textarea
                      name={field.name}
                      defaultValue={
                        initialValues?.[field.name]?.toString() ??
                        field.default
                      }
                      required={!field.optional && field.name !== "notes" && field.name !== "instructions"}
                    />
                  ) : (
                    <input
                      name={field.name}
                      type={field.type ?? "text"}
                      defaultValue={
                        initialValues?.[field.name]?.toString() ??
                        field.default
                      }
                      step={field.type === "number" ? "0.001" : undefined}
                      min={field.name === "quantity" ? 1 : undefined}
                      max={field.name === "quantity" ? 100 : undefined}
                      required={!field.optional && field.name !== "notes" && field.name !== "reason" && field.name !== "instructions"}
                    />
                  )}
                </label>
                )
              )}
            </div>
            {error && <div className="auth-error">{error}</div>}
            <div className="dialog-actions">
              <button
                type="button"
                className="button"
                onClick={() => setOpen(false)}
              >
                Cancel
              </button>
              <button className="button primary" disabled={pending}>
                {pending
                  ? "Processing…"
                  : submitLabel ?? "Commit transaction"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}

const defaults: Record<string, string> = {
  inventory: "receive",
  "job-orders": "create",
  warehouse: "move",
  packaging: "receive",
  production: "record",
  "quality-control": "handover",
  users: "invite",
  settings: "save",
};
