import { test, expect, type Organization } from "../fixtures/test";

test.describe("Organization navigation", () => {
  test("switching and refreshed deep links show the organization named by the URL", async ({
    organizations,
    scenario,
  }, testInfo) => {
    const first: Organization = await scenario.createOrganization("Cedar Studio");
    const second: Organization = await scenario.createOrganization("Birch Studio");
    await organizations.goto();
    await organizations.page.screenshot({ path: testInfo.outputPath("organizations-desktop.png"), fullPage: true });
    await organizations.open(first);
    await organizations.backToList();
    await organizations.open(second);
    await expect(organizations.main.getByRole("heading", { name: first.name, exact: true })).toBeHidden();
    await organizations.page.reload();
    await organizations.expectWorkspace(second);
  });
});
