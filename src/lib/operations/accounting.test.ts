import { describe, expect, it } from "vitest";
import {
  assertSufficientStock,
  calculateOrderProgress,
  calculateRequiredBoxes,
  calculateRequiredPallets,
  calculateWeightVariance,
  isVarianceReviewRequired,
  reconcileProductionWeights,
} from "./accounting";

describe("inventory and production accounting", () => {
  it("preserves unexplained variance instead of classifying it as waste", () => {
    expect(
      calculateWeightVariance({
        startingKg: 50,
        packedKg: 38,
        remainingKg: 10,
        wasteKg: 1.5,
      }),
    ).toBe(0.5);
  });

  it("supports numeric-safe partial consumption", () => {
    expect(
      calculateWeightVariance({
        startingKg: 0.3,
        packedKg: 0.1,
        remainingKg: 0.2,
        wasteKg: 0,
      }),
    ).toBe(0);
  });

  it("prevents negative stock operations", () => {
    expect(() => assertSufficientStock(10, 10.001)).toThrow(
      "Insufficient inventory",
    );
    expect(() => assertSufficientStock(10, -1)).toThrow(
      "Inventory quantities cannot be negative",
    );
  });

  it("caps visible order progress at 100 percent", () => {
    expect(calculateOrderProgress(1000, 720)).toBe(72);
    expect(calculateOrderProgress(1000, 1020)).toBe(100);
  });

  it("rounds partial boxes and pallets up", () => {
    expect(calculateRequiredBoxes(1001, 10)).toBe(101);
    expect(calculateRequiredPallets(101, 32)).toBe(4);
  });

  it("requires review only when variance exceeds configured tolerance", () => {
    expect(isVarianceReviewRequired(0.5, 0.5)).toBe(false);
    expect(isVarianceReviewRequired(-0.501, 0.5)).toBe(true);
  });

  it("separates packed output from waste without double-deducting stock", () => {
    expect(reconcileProductionWeights(10, 9, 1)).toEqual({
      stockIssueKg: 9,
      packedKg: 9,
      wasteKg: 1,
    });
  });

  it("rejects production weights that do not reconcile", () => {
    expect(() => reconcileProductionWeights(10, 8, 1)).toThrow(
      "Consumed weight must equal packed weight plus waste.",
    );
  });
});
