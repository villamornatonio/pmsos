export type OrderPriority = "Urgent" | "High" | "Normal" | "Low";
export type OrderStatus =
  | "In Progress"
  | "Ready for Production"
  | "QC Pending"
  | "Awaiting Stock"
  | "On Hold"
  | "Completed"
  | "Cancelled";

export interface JobOrder {
  id: string;
  number: string;
  customer: string;
  product: string;
  priority: OrderPriority;
  requiredKg: number;
  plannedStartAt: string | null;
  weightPerBoxKg: number;
  boxesPerPallet: number;
  instructions: string | null;
  notes: string | null;
  currentSessionNumber: string | null;
  currentSessionOpen: boolean;
  packedKg: number;
  remainingKg: number;
  progress: number;
  boxes: number;
  pallets: number;
  due: string;
  shift: string;
  qc: string;
  status: OrderStatus;
  lastHandover: string;
  productOnHandKg: number;
  productReservedKg: number;
  productReservedOtherKg: number;
  productSurplusKg: number;
  productReady: boolean;
  packagingStatus: "Ready" | "Shortage" | "Not configured";
  packagingRequirements: Array<{
    materialId: string;
    name: string;
    sku: string;
    required: number;
    available: number;
    reserved: number;
    shortage: number;
  }>;
  shiftSummary: Array<{
    name: string;
    packedKg: number;
    boxes: number;
    pallets: number;
    wasteKg: number;
    sessionCount: number;
    qcOperators: string[];
  }>;
}

export interface WarehouseBay {
  number: string;
  name: string;
  weightKg: number;
  containers: number;
  utilization: number;
  products: string[];
  status: "Operational" | "Near capacity" | "Low stock";
}

export interface DashboardData {
  source: "postgres" | "supabase" | "demo";
  metrics: {
    packedTodayKg: number;
    boxesToday: number;
    palletsToday: number;
    activeOrders: number;
    completedToday: number;
    qcPending: number;
    wasteTodayKg: number;
    varianceTodayKg: number;
  };
  orders: JobOrder[];
  bays: WarehouseBay[];
  productionTrend: Array<{
    label: string;
    packedKg: number;
    wasteKg: number;
    boxes: number;
    pallets: number;
    shifts: Array<{
      id: string;
      name: string;
      packedKg: number;
      boxes: number;
      pallets: number;
      wasteKg: number;
      sessionCount: number;
    }>;
  }>;
  qcAttention: {
    jobNumber: string;
    varianceKg: number;
    explanation: string;
  } | null;
  recentActivity: Array<{
    title: string;
    detail: string;
    time: string;
  }>;
}
