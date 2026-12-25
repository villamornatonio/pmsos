import { expect, test } from "@playwright/test";
import { login, seededUsers } from "./auth";

test.beforeEach(async ({ page }) => {
  await login(page, seededUsers.admin.email);
});

test("recent activity is attached to quick actions", async ({ page }) => {
  const quickActions = page
    .getByRole("heading", { name: "Quick actions" })
    .locator("xpath=ancestor::section[1]");
  await expect(quickActions.getByRole("heading", { name: "Recent activity" })).toBeVisible();
  await expect(
    page.locator(".side-stack > section").filter({
      has: page.getByRole("heading", { name: "Recent activity" }),
    }),
  ).toHaveCount(1);
});

test("sidebar minimizes and retains icons for navigation", async ({ page }) => {
  const navigation = page.getByRole("navigation", { name: "Main navigation" });
  await page.getByRole("button", { name: "Minimize navigation" }).click();
  await expect(page.locator(".app-shell")).toHaveClass(/sidebar-collapsed/);
  await expect(navigation.getByRole("link", { name: "Reports" })).toBeVisible();
  await page.getByRole("button", { name: "Expand navigation" }).click();
  await expect(page.locator(".app-shell")).not.toHaveClass(/sidebar-collapsed/);
});

test("dashboard job search and priority filter combine without empty-state drift", async ({
  page,
}) => {
  const search = page.getByLabel("Search job orders");
  await search.fill("no-such-order");
  await expect(page.getByText("No job orders match the current search and filters.")).toBeVisible();
  await search.fill("");
  await page.getByLabel("Filter by priority").selectOption("urgent");
  await expect(page.locator(".main-stack table tbody tr").first()).toContainText(
    "Urgent",
  );
});

test("production trend shows output for all three shifts on every day", async ({
  page,
}) => {
  const dayGroups = page.locator(".production-chart .bar-group");
  await expect(dayGroups.first()).toBeVisible();
  await expect(dayGroups.first().locator(".bar-column")).toHaveCount(3);
  await expect(dayGroups.first().locator(".bar-shift-name")).toHaveText([
    "M",
    "A",
    "N",
  ]);
  const shiftOutputs = await dayGroups.first().locator(".bar-output").allTextContents();
  expect(shiftOutputs).toHaveLength(3);
  expect(shiftOutputs.every((output) => /kg$/.test(output))).toBe(true);
});

test("completed job orders provide printable pallet labels with QR codes", async ({
  page,
}) => {
  await page.goto("/job-orders");
  const completedRow = page
    .getByRole("table")
    .locator("tbody tr")
    .filter({ hasText: "Completed" })
    .first();
  await expect(completedRow).toBeVisible();
  await completedRow.getByRole("button", { name: "Print pallet label" }).click();
  const dialog = page.getByRole("dialog", { name: "Pallet labels" });
  await expect(dialog.locator(".pallet-label").first()).toBeVisible();
  await expect(dialog.locator(".pallet-label-qr svg")).toHaveCount(
    await dialog.locator(".pallet-label").count(),
  );
  await expect(dialog.locator(".pallet-label").first()).toContainText(
    "Final QC signed",
  );
});
