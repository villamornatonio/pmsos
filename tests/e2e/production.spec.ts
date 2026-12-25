import { expect, test } from "@playwright/test";
import { login, seededUsers } from "./auth";

test.beforeEach(async ({ page }) => {
  await login(page, seededUsers.qc.email);
  await page.goto("/production");
});

test("record output lists only non-empty containers for the session product", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Record output" }).click();
  const dialog = page.locator(".action-dialog").last();
  await dialog.getByLabel("Open session number").selectOption("PS-184-MORNING");
  const container = dialog.getByLabel("Container used");
  await expect(container.locator("option")).toContainText([
    "Select container used",
    "BIN-001 · Beef Tendons · 38",
    "BOX-101 · Beef Tendons · 5",
  ]);
  const optionText = (await container.locator("option").allTextContents()).join(" ");
  expect(optionText).not.toContain("Chicken Necks");
  expect(optionText).not.toContain("Empty");
});

test("changing production session resets an incompatible container choice", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Record output" }).click();
  const dialog = page.locator(".action-dialog").last();
  const session = dialog.getByLabel("Open session number");
  await session.selectOption("PS-184-MORNING");
  const container = dialog.getByLabel("Container used");
  await container.selectOption("BIN-001");
  await session.selectOption("PS-184-MORNING");
  await expect(container).toHaveValue("");
});

test("QC user sees production actions but not administrator setup", async ({
  page,
}) => {
  await expect(page.getByRole("button", { name: "Start production session" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Record output" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Users" })).toHaveCount(0);
});
