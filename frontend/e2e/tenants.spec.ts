import {
  test,
  expect,
  type APIResponse,
  type BrowserContext,
  type Locator,
  type Page,
  type Response,
  type Route,
} from "@playwright/test";
import { apiOrigin, backToList, createOrganization, fixtures, signIn } from "./support";

test("account entry, validation, creation, duplicate labels, switching and refresh", async ({ page }, testInfo) => {
  await signIn(page, fixtures.actors.flow);
  const cookies: Awaited<ReturnType<BrowserContext["cookies"]>> = await page.context().cookies(apiOrigin);
  expect(cookies.find((cookie) => cookie.name === "tenantflow_session_dev")).toMatchObject({
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
  });
  await page.getByRole("link", { name: "View account" }).click();
  await page.getByRole("link", { name: "Your organizations", exact: true }).click();
  await expect(page.getByText("No organizations yet. Create one to get started.")).toBeVisible();
  const create: Locator = page.getByRole("button", { name: "Create organization", exact: true });
  await create.click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("single-line name");
  const name: Locator = page.getByLabel("Organization name", { exact: true });
  await name.fill("😀".repeat(101));
  await create.click();
  await expect(name).toHaveAttribute("aria-invalid", "true");
  const first: string = await createOrganization(page, "Cedar Studio");
  await expect(page.getByText("Owner", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("heading", { name: "Cedar Studio", exact: true })).toBeVisible();
  await backToList(page);
  const second: string = await createOrganization(page, "Birch Studio");
  expect(second).not.toBe(first);
  await backToList(page);
  const duplicate: string = await createOrganization(page, "Cedar Studio");
  expect(duplicate).not.toBe(first);
  await backToList(page);
  await expect(page.getByRole("link", { name: "Open Cedar Studio", exact: true })).toHaveCount(2);
  await page.screenshot({ path: testInfo.outputPath("organizations-desktop.png"), fullPage: true });
  await page.locator(`.organization-item a[href="/organizations/${second}"]`).first().click();
  await expect(page).toHaveURL("/organizations/" + second);
  await expect(page.getByRole("heading", { name: "Birch Studio", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Cedar Studio", exact: true })).toBeHidden();
});

test("independent browser contexts enforce A/B tenant isolation in lists and deep links", async ({ browser, page }) => {
  const otherContext: BrowserContext = await browser.newContext({ baseURL: "http://localhost:3000" });
  try {
    const other: Page = await otherContext.newPage();
    await signIn(page, fixtures.actors.owner);
    await page.goto("/organizations");
    await expect(page.getByRole("link", { name: "Open Private A workspace", exact: true })).toBeVisible();
    await signIn(other, fixtures.actors.outsider);
    await other.goto("/organizations");
    await expect(other.getByText("No organizations yet. Create one to get started.")).toBeVisible();
    const otherId: string = await createOrganization(other, "Private B workspace");
    const denied: Promise<Response> = other.waitForResponse(apiOrigin + "/tenants/" + fixtures.tenants.owner.id);
    await other.goto("/organizations/" + fixtures.tenants.owner.id);
    expect((await denied).status()).toBe(404);
    await expect(other.getByRole("main").getByRole("alert")).toContainText("Organization unavailable");
    await expect(other.getByText("Private A workspace", { exact: true })).toBeHidden();
    const inverse: Promise<Response> = page.waitForResponse(apiOrigin + "/tenants/" + otherId);
    await page.goto("/organizations/" + otherId);
    expect((await inverse).status()).toBe(404);
    await expect(page.getByRole("main").getByRole("alert")).toContainText("Organization unavailable");
    await expect(page.getByText("Private B workspace", { exact: true })).toBeHidden();
    await page.goto("/organizations");
    await expect(page.getByRole("link", { name: "Open Private A workspace", exact: true })).toBeVisible();
    await expect(page.getByText("Private B workspace", { exact: true })).toBeHidden();
  } finally {
    await otherContext.close();
  }
});

test("pending accounts get verification recovery on both organization routes", async ({ page }) => {
  await signIn(page, fixtures.actors.pending);
  for (const route of ["/organizations", "/organizations/" + fixtures.tenants.owner.id]) {
    await page.goto(route);
    await expect(page.getByRole("link", { name: "Verify your email", exact: true })).toHaveAttribute(
      "href",
      "/auth/verify-email",
    );
    await expect(page.getByRole("link", { name: "Your account", exact: true })).toBeVisible();
    await expect(page.getByText("Private A workspace", { exact: true })).toBeHidden();
    await expect(page.getByLabel("Organization name", { exact: true })).toBeHidden();
  }
  await page.getByRole("link", { name: "Verify your email", exact: true }).click();
  await expect(page).toHaveURL("/auth/verify-email");
});

test("logout in another tab removes workspace content on the next authenticated read", async ({ page, context }) => {
  await signIn(page, fixtures.actors.authLoss);
  await page.goto("/organizations/" + fixtures.tenants.authLoss.id);
  await expect(page.getByRole("heading", { name: "Session-bound workspace", exact: true })).toBeVisible();
  const account: Page = await context.newPage();
  await account.goto("/account");
  await account.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(account.getByRole("main").getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("main").getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Session-bound workspace", exact: true })).toBeHidden();
});

test("a lost response after a real commit requires reconciliation and never retries the POST", async ({
  page,
  context,
}) => {
  await signIn(page, fixtures.actors.uncertain);
  await page.goto("/organizations");
  await expect(page.getByText("No organizations yet. Create one to get started.")).toBeVisible();
  let postCount: number = 0;
  let committedId: string | undefined;
  let release!: () => void;
  const released: Promise<void> = new Promise<void>((resolve) => {
    release = resolve;
  });
  await context.route(apiOrigin + "/tenants", async (route: Route) => {
    if (route.request().method() !== "POST") {
      await route.continue();
      return;
    }
    postCount++;
    const result: APIResponse = await route.fetch();
    expect(result.status()).toBe(201);
    const body: { data: { tenant: { id: string } } } = await result.json();
    committedId = body.data.tenant.id;
    await released;
    await route.abort("connectionreset");
  });
  try {
    await page.getByLabel("Organization name", { exact: true }).fill("Committed despite lost response");
    await page.getByRole("button", { name: "Create organization", exact: true }).click();
    await expect.poll(() => committedId).toBeTruthy();
    await expect(page.getByRole("button", { name: "Creating…", exact: true })).toBeDisabled();
    // A real second submit event while the response is held must not launch another mutation.
    await page.locator("form").dispatchEvent("submit");
    expect(postCount).toBe(1);
  } finally {
    release();
  }
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Creation may have completed");
  await expect(page.getByLabel("Organization name", { exact: true })).toHaveValue("Committed despite lost response");
  await expect(page.getByRole("button", { name: "Create organization", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Check organizations", exact: true }).click();
  await expect(page.getByRole("link", { name: "Open Committed despite lost response", exact: true })).toHaveAttribute(
    "href",
    "/organizations/" + committedId,
  );
  await page.getByRole("button", { name: "Create another organization", exact: true }).click();
  await expect(page.getByRole("button", { name: "Create organization", exact: true })).toBeEnabled();
  expect(postCount).toBe(1);
  await page.getByRole("link", { name: "Open Committed despite lost response", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Committed despite lost response", exact: true })).toBeVisible();
});

test("real pagination, escaped names, mobile reflow and keyboard focus remain usable", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await signIn(page, fixtures.actors.paged);
  const navigation: Response | null = await page.goto("/organizations");
  expect(navigation?.headers()["cache-control"]).toContain("no-store");
  expect(navigation?.headers()["referrer-policy"]).toBe("no-referrer");
  await expect(page.locator(".organization-item")).toHaveCount(20);
  await page.getByRole("button", { name: "Load more", exact: true }).click();
  await expect(page.locator(".organization-item")).toHaveCount(23);
  await expect(page.getByRole("button", { name: "Load more", exact: true })).toBeHidden();
  await expect(page.getByRole("link", { name: "<script>plain text</script>", exact: true })).toBeVisible();
  expect(await page.locator(".organization-item script").count()).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByLabel("Organization name", { exact: true }).focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Create organization", exact: true })).toBeFocused();
  const detail: Promise<Response> = page.waitForResponse(apiOrigin + "/tenants/" + fixtures.tenants.paged[22].id);
  await page.getByRole("link", { name: "Open <script>plain text</script>", exact: true }).click();
  expect((await detail).status()).toBe(200);
  await expect(page).toHaveURL("/organizations/" + fixtures.tenants.paged[22].id);
  await expect(page.getByRole("heading", { name: "<script>plain text</script>", exact: true })).toBeVisible();
  await expect(page.locator(".workspace-summary")).toBeVisible();
  await expect(page.getByText("Loading organization…", { exact: true })).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath("organization-mobile.png"), fullPage: true });
  await expect(page.getByRole("heading", { name: "<script>plain text</script>", exact: true })).toBeVisible();
});

test("signed-out list and deep links offer sign-in without exposing tenant data", async ({ page }) => {
  for (const route of ["/organizations", "/organizations/" + fixtures.tenants.owner.id]) {
    await page.goto(route);
    await expect(page.getByRole("main").getByRole("link", { name: "Sign in", exact: true })).toBeVisible();
    await expect(page.getByText("Private A workspace", { exact: true })).toBeHidden();
  }
});
