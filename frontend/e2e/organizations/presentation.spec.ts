import type { Response } from "@playwright/test";
import { test, expect, type Organization } from "../fixtures/test";

test.describe("Organization presentation", () => {
  test("organization names remain escaped plain text", async ({ organizations, scenario }) => {
    const organization: Organization = await scenario.createOrganization("<script>plain text</script>");
    await organizations.goto();
    await expect(organizations.main.getByRole("link", { name: organization.name, exact: true })).toBeVisible();
    await expect(organizations.cards.locator("script")).toHaveCount(0);
    await organizations.open(organization);
  });
  test("mobile list and workspace reflow preserve keyboard access and privacy headers", async ({
    organizations,
    scenario,
  }, testInfo) => {
    const organization: Organization = await scenario.createOrganization(
      "A workspace with a long name for mobile layout",
    );
    await organizations.page.setViewportSize({ width: 375, height: 812 });
    const navigation: Response | null = await organizations.page.goto("/organizations");
    expect(navigation?.headers()["cache-control"]).toContain("no-store");
    expect(navigation?.headers()["referrer-policy"]).toBe("no-referrer");
    await expect(organizations.cards).toHaveCount(1);
    expect(await organizations.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
      true,
    );
    await organizations.name.focus();
    await organizations.page.keyboard.press("Tab");
    await expect(organizations.createButton).toBeFocused();
    await organizations.open(organization);
    expect(await organizations.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
      true,
    );
    await organizations.page.screenshot({ path: testInfo.outputPath("organization-mobile.png"), fullPage: true });
    await organizations.expectWorkspace(organization);
  });
});
