export interface WeightAccount {
  startingKg: number;
  packedKg: number;
  remainingKg: number;
  wasteKg: number;
}

export function calculateWeightVariance(account: WeightAccount): number {
  const expectedAccounted =
    account.packedKg + account.remainingKg + account.wasteKg;
  return normalizeWeight(account.startingKg - expectedAccounted);
}

export function calculateOrderProgress(requiredKg: number, packedKg: number): number {
  if (requiredKg <= 0) {
    throw new Error("Required weight must be greater than zero.");
  }

  return Math.min(100, normalizeWeight((packedKg / requiredKg) * 100));
}

export function calculateRequiredBoxes(requiredKg: number, weightPerBoxKg: number): number {
  if (requiredKg <= 0 || weightPerBoxKg <= 0) {
    throw new Error("Required weight and weight per box must be greater than zero.");
  }

  return Math.ceil(requiredKg / weightPerBoxKg);
}

export function calculateRequiredPallets(boxes: number, boxesPerPallet: number): number {
  if (boxes < 0 || boxesPerPallet <= 0) {
    throw new Error("Boxes cannot be negative and boxes per pallet must be greater than zero.");
  }

  return Math.ceil(boxes / boxesPerPallet);
}

export function assertSufficientStock(availableKg: number, requestedKg: number): void {
  if (availableKg < requestedKg) {
    throw new Error("Insufficient inventory for the requested operation.");
  }

  if (availableKg < 0 || requestedKg < 0) {
    throw new Error("Inventory quantities cannot be negative.");
  }
}

export function isVarianceReviewRequired(varianceKg: number, toleranceKg: number): boolean {
  return Math.abs(varianceKg) > toleranceKg;
}

export function reconcileProductionWeights(
  consumedKg: number,
  packedKg: number,
  wasteKg: number,
): { stockIssueKg: number; packedKg: number; wasteKg: number } {
  if (consumedKg <= 0 || packedKg <= 0 || wasteKg < 0) {
    throw new Error("Production quantities cannot be negative.");
  }
  if (
    Math.abs(
      normalizeWeight(consumedKg - packedKg - wasteKg),
    ) > 0.001
  ) {
    throw new Error("Consumed weight must equal packed weight plus waste.");
  }
  return {
    stockIssueKg: normalizeWeight(consumedKg - wasteKg),
    packedKg: normalizeWeight(packedKg),
    wasteKg: normalizeWeight(wasteKg),
  };
}

function normalizeWeight(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}
