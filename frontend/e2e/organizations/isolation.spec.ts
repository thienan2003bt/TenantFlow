import type { BrowserContext, Page, Response } from "@playwright/test";
import { test, expect, authenticate, type Actor, type Organization } from "../fixtures/test";
import { apiOrigin, frontendOrigin } from "../fixtures/runtime";
import { OrganizationsPage } from "../pages/organizations.page";

test.describe("Tenant isolation", () => {
  test("independent A/B contexts cannot list or open each other's organizations", async ({
    browser,
    organizations,
    scenario,
  }) => {
    const otherActor: Actor = await scenario.createActor();
    const first: Organization = await scenario.createOrganization("Private A workspace");
    const second: Organization = await scenario.createOrganization("Private B workspace", otherActor);
    const context: BrowserContext = await browser.newContext({ baseURL: frontendOrigin });
    try {
      await authenticate(context, otherActor);
      const other: Page = await context.newPage();
      const otherOrganizations: OrganizationsPage = new OrganizationsPage(other);
      await organizations.goto();
      await otherOrganizations.goto();
      await expect(organizations.main.getByRole("link", { name: "Open " + first.name, exact: true })).toBeVisible();
      await expect(organizations.main.getByText(second.name, { exact: true })).toBeHidden();
      await expect(
        otherOrganizations.main.getByRole("link", { name: "Open " + second.name, exact: true }),
      ).toBeVisible();
      await expect(otherOrganizations.main.getByText(first.name, { exact: true })).toBeHidden();
      const denial: Promise<Response> = other.waitForResponse(apiOrigin + "/tenants/" + first.id);
      await other.goto("/organizations/" + first.id);
      expect((await denial).status()).toBe(404);
      await expect(otherOrganizations.main.getByRole("alert")).toContainText("Organization unavailable");
      await expect(otherOrganizations.main.getByText(first.name, { exact: true })).toBeHidden();
      const inverse: Promise<Response> = organizations.page.waitForResponse(apiOrigin + "/tenants/" + second.id);
      await organizations.page.goto("/organizations/" + second.id);
      expect((await inverse).status()).toBe(404);
      await expect(organizations.main.getByRole("alert")).toContainText("Organization unavailable");
      await expect(organizations.main.getByText(second.name, { exact: true })).toBeHidden();
    } finally {
      await context.close();
    }
  });
});
