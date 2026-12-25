import { expect, test } from "@playwright/test";
import { login, seededUsers } from "./auth";

for (const user of Object.values(seededUsers)) {
  test(`${user.role} can build and download a styled Excel report`, async ({
    page,
  }) => {
    await login(page, user.email);
    await page.goto("/reports");
    await expect(
      page.getByRole("heading", { name: "Build and download a report" }),
    ).toBeVisible();
    const form = page.locator(".report-filters form");
    await form.locator('select[name="report"]').selectOption("production-by-shift");
    await form.locator('select[name="format"]').selectOption("xlsx");
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Build & download report" }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("production-by-shift.xlsx");
  });
}
