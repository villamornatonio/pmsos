import { expect, test } from "@playwright/test";
import { login, seededUsers } from "./auth";

test.beforeEach(async ({ page }) => {
  await login(page, seededUsers.warehouse.email);
});

test("warehouse table exposes product and defaults to active containers", async ({
  page,
}) => {
  await page.goto("/warehouse");
  const table = page.getByRole("table");
  await expect(table.getByRole("columnheader", { name: "Product" })).toBeVisible();
  await expect(table.getByRole("columnheader", { name: "Remaining" })).toBeVisible();
  await expect(table.getByText("Empty", { exact: true })).toHaveCount(0);

  await page.getByLabel("Product").selectOption("Beef Tendons");
  await expect(table.locator("tbody tr")).toHaveCount(2);
  await expect(table.locator("tbody tr").first()).toContainText("Beef Tendons");
});

test("inventory search and product filter handle no-match records", async ({
  page,
}) => {
  await page.goto("/inventory");
  await page.getByLabel("Search Inventory").fill("not-a-container");
  await expect(page.getByText("No records match the current search.")).toBeVisible();
  await page.getByLabel("Search Inventory").fill("");
  await page.getByLabel("Product").selectOption("Chicken Necks");
  await expect(page.getByRole("table").locator("tbody tr")).toHaveCount(1);
  await expect(page.getByRole("table").locator("tbody tr")).toContainText(
    "Chicken Necks",
  );
});

test("warehouse move action remains available to warehouse staff", async ({
  page,
}) => {
  await page.goto("/warehouse");
  await expect(page.getByRole("button", { name: "Move container" })).toBeVisible();
});

test("receive stock captures physical container quantity", async ({ page }) => {
  await page.goto("/inventory");
  await page.getByRole("button", { name: "Receive container" }).click();
  const dialog = page.locator(".action-dialog").last();
  await expect(dialog.getByLabel("Number of boxes / bins")).toHaveValue("1");
  await expect(dialog.getByLabel("Number of boxes / bins")).toHaveAttribute(
    "min",
    "1",
  );
  await expect(dialog.getByLabel("Weight per box / bin (kg)")).toBeVisible();
});
