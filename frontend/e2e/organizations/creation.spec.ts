import { test, expect, type Organization } from "../fixtures/test";

test.describe("Organization creation", () => {
  test("commits a new organization with owner membership and safe response headers", async ({ organizations }) => {
    await organizations.goto();
    const result: Awaited<ReturnType<typeof organizations.create>> = await organizations.create("Cedar Studio");
    expect(result.response.headers()).toMatchObject({
      "access-control-allow-origin": "http://localhost:3000",
      "access-control-allow-credentials": "true",
      "cache-control": "no-store",
    });
    await expect(organizations.main.getByText("Owner", { exact: true })).toBeVisible();
    await organizations.page.reload();
    await organizations.expectWorkspace(result.organization);
  });
  test("rejects blank and overlong names before sending a mutation", async ({ organizations }) => {
    let mutations: number = 0;
    organizations.page.on("request", (request) => {
      if (request.method() === "POST" && request.url().endsWith("/tenants")) {
        mutations++;
      }
    });
    await organizations.goto();
    await organizations.createButton.click();
    await expect(organizations.main.getByRole("alert")).toContainText("single-line name");
    await organizations.name.fill("😀".repeat(101));
    await organizations.createButton.click();
    await expect(organizations.name).toHaveAttribute("aria-invalid", "true");
    expect(mutations).toBe(0);
  });
  test("duplicate display names identify distinct organizations", async ({ organizations }) => {
    await organizations.goto();
    const first: Organization = (await organizations.create("Shared name")).organization;
    await organizations.backToList();
    const second: Organization = (await organizations.create("Shared name")).organization;
    expect(second.id).not.toBe(first.id);
    await organizations.backToList();
    await expect(organizations.main.getByRole("link", { name: "Open Shared name", exact: true })).toHaveCount(2);
  });
});
