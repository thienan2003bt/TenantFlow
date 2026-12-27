import { test, expect } from "../fixtures/test";

test.describe("Organization listing", () => {
  test("a new actor sees the empty state and create form", async ({ organizations }) => {
    await organizations.goto();
    await expect(organizations.list.getByText("No organizations yet. Create one to get started.")).toBeVisible();
    await expect(organizations.createButton).toBeEnabled();
    await expect(organizations.cards).toHaveCount(0);
  });
  test("loads the next cursor page and refreshes from the first page", async ({ organizations, scenario }) => {
    for (let index: number = 1; index <= 23; index++) {
      await scenario.createOrganization("Workspace " + index);
    }
    await organizations.goto();
    await expect(organizations.cards).toHaveCount(20);
    await organizations.list.getByRole("button", { name: "Load more", exact: true }).click();
    await expect(organizations.cards).toHaveCount(23);
    await expect(organizations.list.getByRole("button", { name: "Load more", exact: true })).toBeHidden();
    await organizations.list.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(organizations.cards).toHaveCount(20);
  });
});
