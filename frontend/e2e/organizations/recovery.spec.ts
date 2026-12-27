import type { APIResponse, Route } from "@playwright/test";
import { test, expect, type Organization } from "../fixtures/test";
import { apiOrigin } from "../fixtures/runtime";

test.describe("Organization recovery", () => {
  test(
    "lost delivery after a real commit pauses creation until explicit reconciliation",
    { tag: "@network" },
    async ({ organizations }) => {
      await organizations.goto();
      let postCount: number = 0;
      let committed: Organization | undefined;
      let release!: () => void;
      const released: Promise<void> = new Promise<void>((resolve) => {
        release = resolve;
      });
      await organizations.page.context().route(apiOrigin + "/tenants", async (route: Route) => {
        if (route.request().method() !== "POST") {
          await route.continue();
          return;
        }
        postCount++;
        const response: APIResponse = await route.fetch();
        expect(response.status()).toBe(201);
        const body: { data: { tenant: Organization } } = await response.json();
        committed = body.data.tenant;
        await released;
        await route.abort("connectionreset");
      });
      try {
        await organizations.name.fill("Committed despite lost response");
        await organizations.createButton.click();
        await expect.poll(() => committed).toBeTruthy();
        await expect(organizations.main.getByRole("button", { name: "Creating…", exact: true })).toBeDisabled();
        await organizations.form.dispatchEvent("submit");
        expect(postCount).toBe(1);
      } finally {
        release();
      }
      await expect(organizations.main.getByRole("alert")).toContainText("Creation may have completed");
      await expect(organizations.name).toHaveValue("Committed despite lost response");
      await expect(organizations.createButton).toBeDisabled();
      await organizations.main.getByRole("button", { name: "Check organizations", exact: true }).click();
      await expect(
        organizations.main.getByRole("link", { name: "Open Committed despite lost response", exact: true }),
      ).toHaveAttribute("href", "/organizations/" + committed!.id);
      await organizations.main.getByRole("button", { name: "Create another organization", exact: true }).click();
      await expect(organizations.createButton).toBeEnabled();
      expect(postCount).toBe(1);
      await organizations.open(committed!);
    },
  );
});
