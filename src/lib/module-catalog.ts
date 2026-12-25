export interface ModuleConfig {
  slug: string;
  title: string;
  eyebrow: string;
  description: string;
  primaryAction: string;
  metrics: Array<{ label: string; value: string; note: string }>;
  columns: string[];
  rows: string[][];
  pagination?: {
    page: number;
    pageSize: number;
    total: number;
  };
  query?: {
    search: string;
    filter: string;
  };
  notice: string;
  dataSource?: "demo" | "postgres" | "supabase";
}

export const moduleCatalog: Record<string, ModuleConfig> = {
  "job-orders": {
    slug: "job-orders",
    title: "Job orders",
    eyebrow: "Production planning",
    description:
      "Plan requirements, reserve material and track packing completion from release to final QC.",
    primaryAction: "Create job order",
    metrics: [
      { label: "Active orders", value: "8", note: "3 high priority" },
      { label: "Ready to release", value: "3", note: "Stock verified" },
      { label: "QC pending", value: "2", note: "Needs final sign-off" },
      { label: "Due today", value: "2", note: "1 urgent" },
    ],
    columns: ["Order", "Product", "QC / shift", "Required", "Progress", "Priority", "Status"],
    rows: [
      ["JO-2026-0248", "Beef Tendons", "M. Thompson · Day", "1,000 kg", "72%", "Urgent", "In Progress"],
      ["JO-2026-0247", "Chicken Necks", "J. Patel · Day", "800 kg", "57%", "High", "In Progress"],
      ["JO-2026-0246", "Chicken Feet", "S. Williams · Morning", "600 kg", "100%", "Normal", "QC Pending"],
      ["JO-2026-0245", "Beef Liver", "Unassigned", "1,200 kg", "16%", "High", "Awaiting Stock"],
    ],
    notice:
      "An order cannot be released or completed when material reservations or final QC sign-off are unresolved.",
  },
  production: {
    slug: "production",
    title: "Production",
    eyebrow: "Shift operations",
    description:
      "Record output, container consumption and weight reconciliation for each production session.",
    primaryAction: "Start production session",
    metrics: [
      { label: "Packed today", value: "1,842 kg", note: "+12.4% vs yesterday" },
      { label: "Boxes", value: "184", note: "Across 4 sessions" },
      { label: "Pallets", value: "6", note: "2 currently loading" },
      { label: "Active sessions", value: "3", note: "Day shift" },
    ],
    columns: ["Session", "Job order", "Shift", "QC operator", "Packed", "Status"],
    rows: [
      ["PS-0428", "JO-2026-0248", "Day", "M. Thompson", "720 kg", "Open"],
      ["PS-0427", "JO-2026-0247", "Day", "J. Patel", "456 kg", "Open"],
      ["PS-0426", "JO-2026-0246", "Morning", "S. Williams", "600 kg", "Handover"],
      ["PS-0425", "JO-2026-0243", "Night", "A. Lee", "294 kg", "Closed"],
    ],
    notice:
      "A closed shift remains immutable. Corrections are posted as new, linked adjustment transactions.",
  },
  warehouse: {
    slug: "warehouse",
    title: "Warehouse",
    eyebrow: "Location control",
    description:
      "Locate stock, inspect bay capacity and preserve the movement history of every container.",
    primaryAction: "Move container",
    metrics: [
      { label: "Available stock", value: "7,100 kg", note: "Across 5 bays" },
      { label: "Active containers", value: "45", note: "14 partial use" },
      { label: "Awaiting relocation", value: "3", note: "Review today" },
      { label: "Empty containers", value: "12", note: "History retained" },
    ],
    columns: ["Container", "Product", "Batch", "Bay", "Type", "Remaining", "Status"],
    rows: [
      ["BIN-0082", "Chicken Feet", "CF-261223-A", "Bay 03", "Bin", "42.8 kg", "Partially Used"],
      ["BIN-0081", "Beef Tendons", "BT-261222-B", "Bay 01", "Bin", "186 kg", "Available"],
      ["BOX-0154", "Chicken Necks", "CN-261220-A", "Bay 02", "Box", "8.4 kg", "Partially Used"],
      ["BIN-0064", "Beef Liver", "BL-261219-A", "Bay 05", "Bin", "0 kg", "Empty"],
    ],
    notice:
      "The active warehouse view shows non-empty containers by product, with location history retained for every movement.",
  },
  inventory: {
    slug: "inventory",
    title: "Inventory",
    eyebrow: "Container traceability",
    description:
      "Track original and remaining product weight by container, processing batch and warehouse location.",
    primaryAction: "Receive stock",
    metrics: [
      { label: "Available stock", value: "7,100 kg", note: "Excludes reserved" },
      { label: "Reserved", value: "1,480 kg", note: "5 active orders" },
      { label: "Partial containers", value: "14", note: "Ready for issue" },
      { label: "Discrepancies", value: "3", note: "1 requires approval" },
    ],
    columns: ["Container", "Product", "Batch", "Bay", "Type", "Remaining", "Status"],
    rows: [
      ["BIN-0082", "Chicken Feet", "CF-261223-A", "Bay 03", "Bin", "42.8 kg", "Partially Used"],
      ["BIN-0081", "Beef Tendons", "BT-261222-B", "Bay 01", "Bin", "186.0 kg", "Available"],
      ["BOX-0154", "Chicken Necks", "CN-261220-A", "Bay 02", "Box", "8.4 kg", "Partially Used"],
      ["BIN-0064", "Beef Liver", "BL-261219-A", "Bay 05", "Bin", "0 kg", "Empty"],
    ],
    notice:
      "Empty containers are never deleted. All stock deductions and repacks are atomic and ledger-backed.",
  },
  packaging: {
    slug: "packaging",
    title: "Packaging",
    eyebrow: "Materials control",
    description:
      "Monitor cartons, bags, labels and liners against minimum levels and job order requirements.",
    primaryAction: "Receive packaging",
    metrics: [
      { label: "Material lines", value: "18", note: "All locations" },
      { label: "Low stock", value: "3", note: "2 critical" },
      { label: "Reserved units", value: "1,940", note: "Current orders" },
      { label: "Received today", value: "420", note: "Units received" },
    ],
    columns: ["SKU", "Material", "Available", "Minimum", "Reserved", "Status"],
    rows: [
      ["CTN-10KG", "10 kg Carton", "2,480", "1,000", "940", "Healthy"],
      ["BAG-12KG", "12 kg Plastic Bag", "1,120", "800", "660", "Healthy"],
      ["LBL-BEEF", "Beef Product Label", "320", "500", "280", "Low Stock"],
      ["LNR-STD", "Standard Packaging Liner", "240", "300", "210", "Low Stock"],
    ],
    notice:
      "Job order release checks packaging availability and prevents conflicting reservations.",
  },
  "quality-control": {
    slug: "quality-control",
    title: "Quality control",
    eyebrow: "Sign-off & reconciliation",
    description:
      "Review shift handovers, unexplained weight variance, waste records and final inspection results.",
    primaryAction: "Submit inspection",
    metrics: [
      { label: "QC pending", value: "2", note: "Final inspections" },
      { label: "Open handovers", value: "1", note: "Due this shift" },
      { label: "Variance reviews", value: "3", note: "1 above tolerance" },
      { label: "Approved today", value: "6", note: "No rejections" },
    ],
    columns: ["Record", "Job order", "Shift", "Packed", "Variance", "Submitted by", "Status", "Corrections"],
    rows: [
      ["SO-0426", "JO-2026-0246", "Morning", "600 kg", "1.2 kg", "S. Williams", "Review", "0"],
      ["SO-0425", "JO-2026-0243", "Night", "294 kg", "0.2 kg", "A. Lee", "Signed", "1"],
      ["QI-0087", "JO-2026-0242", "Day", "720 kg", "0.0 kg", "M. Thompson", "Signed", "0"],
      ["SO-0422", "JO-2026-0241", "Night", "460 kg", "0.9 kg", "A. Lee", "Signed", "0"],
    ],
    notice:
      "Shift sign-off closes a session but does not complete the order. Final QC sign-off is a separate control.",
  },
  reports: {
    slug: "reports",
    title: "Reports & exports",
    eyebrow: "Operational intelligence",
    description:
      "Audit inventory, production, waste and QC performance with date filters and CSV export.",
    primaryAction: "Export CSV",
    metrics: [
      { label: "Reports", value: "24", note: "Across 4 categories" },
      { label: "Date range", value: "7 days", note: "Current filter" },
      { label: "Exports today", value: "5", note: "Generated by team" },
      { label: "Audit events", value: "1,284", note: "Fully traceable" },
    ],
    columns: ["Report", "Category", "Period", "Records", "Last exported", "Owner"],
    rows: [
      ["Daily packed kilograms", "Production", "Today", "4", "10:20", "Team Leader"],
      ["Stock by product", "Inventory", "Live", "18", "09:45", "Warehouse"],
      ["Waste by category", "Waste", "7 days", "42", "Yesterday", "Admin"],
      ["Variance approvals", "QC", "30 days", "16", "Yesterday", "Team Leader"],
    ],
    notice:
      "Exports preserve the selected date range and report filters. Derived totals are calculated from ledger records.",
  },
  users: {
    slug: "users",
    title: "Users & roles",
    eyebrow: "Access management",
    description:
      "Invite staff, assign operational roles and deactivate access without removing audit history.",
    primaryAction: "Invite user",
    metrics: [
      { label: "Active users", value: "14", note: "Across 4 roles" },
      { label: "Administrators", value: "2", note: "Protected access" },
      { label: "QC personnel", value: "5", note: "All shifts" },
      { label: "Pending invites", value: "2", note: "Expires in 5 days" },
    ],
    columns: ["User UUID", "User", "Role", "Shift", "Status", "Last active", "Access"],
    rows: [
      ["00000000-0000-0000-0000-000000000000", "Talia Natonio", "ADMIN", "All", "Active", "Now", "All modules"],
      ["00000000-0000-0000-0000-000000000001", "M. Thompson", "QC", "Day", "Active", "4 min ago", "QC + Production"],
      ["00000000-0000-0000-0000-000000000002", "J. Patel", "QC", "Day", "Active", "12 min ago", "QC + Production"],
      ["00000000-0000-0000-0000-000000000003", "R. Wilson", "WAREHOUSE", "Night", "Active", "1 hr ago", "Warehouse"],
    ],
    notice:
      "The first administrator is created only when no administrator exists. Later users are invited by an authorized administrator.",
  },
  settings: {
    slug: "settings",
    title: "Application settings",
    eyebrow: "Operational configuration",
    description:
      "Configure business rules, warehouse locations, shifts, container types and reconciliation tolerances.",
    primaryAction: "Save configuration",
    metrics: [
      { label: "Warehouse bays", value: "5", note: "All active" },
      { label: "Product types", value: "12", note: "4 categories" },
      { label: "Weight tolerance", value: "0.5 kg", note: "Default threshold" },
      { label: "Timezone", value: "Pacific/Auckland", note: "Business date" },
    ],
    columns: ["Entity", "Name / key", "Record UUID", "Configuration", "Status", "Last changed"],
    rows: [
      ["bay", "Raw Materials Bay 1", "00000000-0000-0000-0000-000000000000", "Capacity 8,000 kg", "Active", "22 Dec"],
      ["product", "Beef Tendons", "00000000-0000-0000-0000-000000000001", "BT · kg", "Active", "19 Dec"],
      ["setting", "variance_tolerance_kg", "variance_tolerance_kg", "0.5 kg", "Active", "15 Dec"],
      ["setting", "qc_final_signoff_required", "qc_final_signoff_required", "Required", "Active", "12 Dec"],
    ],
    notice:
      "Operational rules are stored in database configuration and never hardcoded into transactional workflows.",
  },
};
