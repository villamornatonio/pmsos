import { describe, expect, it } from "vitest";
import { containersBySession } from "./inventory-actions";

describe("production container choices", () => {
  const containers = [
    {
      container_id: "BIN-BEEF",
      product_name: "Beef Tendons",
      current_weight_kg: "18.5",
      status: "AVAILABLE",
    },
    {
      container_id: "BIN-EMPTY",
      product_name: "Beef Tendons",
      current_weight_kg: "0",
      status: "EMPTY",
    },
    {
      container_id: "BIN-HOLD",
      product_name: "Beef Tendons",
      current_weight_kg: "4",
      status: "QUARANTINED",
    },
    {
      container_id: "BIN-CHICKEN",
      product_name: "Chicken Necks",
      current_weight_kg: "25",
      status: "AVAILABLE",
    },
  ];

  it("returns only non-empty containers matching the job product", () => {
    const result = containersBySession(
      [{ session: "PS-1", product: "Beef Tendons" }],
      containers,
    );
    expect(result["PS-1"]).toEqual([
      {
        value: "BIN-BEEF",
        label: "BIN-BEEF · Beef Tendons · 18.5 kg",
      },
    ]);
  });

  it("returns an explicit empty set when the session has no usable stock", () => {
    expect(
      containersBySession(
        [{ session: "PS-2", product: "Beef Liver" }],
        containers,
      )["PS-2"],
    ).toEqual([]);
  });

  it("builds independent choices for concurrent sessions", () => {
    const result = containersBySession(
      [
        { session: "PS-BEEF", product: "Beef Tendons" },
        { session: "PS-CHICKEN", product: "Chicken Necks" },
      ],
      containers,
    );
    expect(result["PS-BEEF"].map((option) => option.value)).toEqual(["BIN-BEEF"]);
    expect(result["PS-CHICKEN"].map((option) => option.value)).toEqual([
      "BIN-CHICKEN",
    ]);
  });
});
