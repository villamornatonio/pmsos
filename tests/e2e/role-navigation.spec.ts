import { expect, test } from "@playwright/test";
import { login, seededUsers } from "./auth";

for (const [name, user] of Object.entries(seededUsers)) {
  test(`${name} can sign in and sees only authorized navigation`, async ({
    page,
  }) => {
    await login(page, user.email);
    await expect(page.getByRole("heading", { name: `Welcome, ${user.heading}` })).toBeVisible();

    const navigation = page.getByRole("navigation", { name: "Main navigation" });
    await expect(navigation.getByRole("link", { name: "Reports" })).toBeVisible();
    if (user.role === "ADMIN") {
      await expect(navigation.getByRole("link", { name: "Users" })).toBeVisible();
      await expect(navigation.getByRole("link", { name: "Settings" })).toBeVisible();
    } else {
      await expect(navigation.getByRole("link", { name: "Users" })).toHaveCount(0);
      await expect(navigation.getByRole("link", { name: "Settings" })).toHaveCount(0);
    }
  });
}

test("warehouse user is redirected away from administration routes", async ({
  page,
}) => {
  await login(page, seededUsers.warehouse.email);
  await page.goto("/users");
  await expect(page).toHaveURL("/");
  await page.goto("/settings");
  await expect(page).toHaveURL("/");
});
