import type { BrowserContext, Page } from "@playwright/test";
import { test, expect, authenticate, type Actor, type Organization } from "../fixtures/test";
import { apiOrigin } from "../fixtures/runtime";
import { LoginPage } from "../pages/login.page";

test.describe("Organization access", () => {
  test("password login and the account link restore an empty organization list", async ({ page, scenario }) => {
    await new LoginPage(page).signIn(scenario.actor);
    const cookies: Awaited<ReturnType<BrowserContext["cookies"]>> = await page.context().cookies(apiOrigin);
    expect(cookies.find((cookie) => cookie.name === "tenantflow_session_dev")).toMatchObject({
      httpOnly: true,
      sameSite: "Lax",
      path: "/",
    });
    await page.getByRole("link", { name: "View account" }).click();
    await page.getByRole("link", { name: "Your organizations", exact: true }).click();
    await expect(page.getByText("No organizations yet. Create one to get started.")).toBeVisible();
  });
  test("signed-out list and detail routes offer sign-in without tenant data", async ({ page, scenario }) => {
    const organization: Organization = await scenario.createOrganization("Private workspace");
    for (const route of ["/organizations", "/organizations/" + organization.id]) {
      await page.goto(route);
      await expect(page.getByRole("main").getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
      await expect(page.getByText(organization.name, { exact: true })).toBeHidden();
    }
  });
  test("pending accounts reach verification recovery from list and detail", async ({ page, scenario }) => {
    const pending: Actor = await scenario.createActor({ verified: false });
    const organization: Organization = await scenario.createOrganization("Private workspace");
    await authenticate(page.context(), pending);
    for (const route of ["/organizations", "/organizations/" + organization.id]) {
      await page.goto(route);
      await expect(page.getByRole("link", { name: "Verify your email", exact: true })).toHaveAttribute(
        "href",
        "/auth/verify-email",
      );
      await expect(page.getByRole("link", { name: "Your account", exact: true })).toBeVisible();
      await expect(page.getByText(organization.name, { exact: true })).toBeHidden();
      await expect(page.getByLabel("Organization name", { exact: true })).toBeHidden();
    }
    await page.getByRole("link", { name: "Verify your email", exact: true }).click();
    await expect(page).toHaveURL("/auth/verify-email");
  });
  test("logout in another tab clears the next workspace read", async ({
    authenticatedPage: page,
    scenario,
    organizations,
  }) => {
    const organization: Organization = await scenario.createOrganization("Session-bound workspace");
    await page.goto("/organizations/" + organization.id);
    await organizations.expectWorkspace(organization);
    const account: Page = await page.context().newPage();
    await account.goto("/account");
    await account.getByRole("button", { name: "Sign out", exact: true }).click();
    await expect(account.getByRole("main").getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
    await page.reload();
    await expect(organizations.main.getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
    await expect(organizations.main.getByRole("heading", { name: organization.name, exact: true })).toBeHidden();
  });
});
