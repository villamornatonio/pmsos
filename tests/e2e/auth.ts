import { expect, type Page } from "@playwright/test";

export const seededUsers = {
  admin: {
    email: "admin@pms.local",
    heading: "System Administrator",
    role: "ADMIN",
  },
  qc: {
    email: "m.taylor@pms.local",
    heading: "M. Taylor",
    role: "QC",
  },
  warehouse: {
    email: "s.morgan@pms.local",
    heading: "S. Morgan",
    role: "WAREHOUSE",
  },
  teamLeader: {
    email: "r.wilson@pms.local",
    heading: "R. Wilson",
    role: "TEAM_LEADER",
  },
} as const;

export async function login(page: Page, email: string) {
  const password = process.env.E2E_PASSWORD;
  if (!password) {
    throw new Error(
      "E2E_PASSWORD must reference an explicitly provisioned test account.",
    );
  }
  await page.goto("/login");
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL("/");
}
