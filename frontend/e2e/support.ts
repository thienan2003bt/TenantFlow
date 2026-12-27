import { expect, type Page, type Response } from "@playwright/test";

export interface Actor {
  id: string;
  email: string;
}
export interface Organization {
  id: string;
  name: string;
}
interface BrowserFixtures {
  runId: string;
  password: string;
  actors: Record<"flow" | "owner" | "outsider" | "pending" | "authLoss" | "uncertain" | "paged", Actor>;
  tenants: { owner: Organization; authLoss: Organization; paged: Organization[] };
}

export const fixtures: BrowserFixtures = JSON.parse(process.env.TENANTFLOW_BROWSER_FIXTURES ?? "null");
if (fixtures === null || fixtures.runId !== process.env.TENANTFLOW_BROWSER_RUN) {
  throw new Error("Missing owned acceptance fixture; use npm run test:browser.");
}
export const apiOrigin: string = "http://localhost:14400";

export async function signIn(page: Page, actor: Actor): Promise<void> {
  await page.goto("/auth/login");
  await page.getByLabel("Email", { exact: true }).fill(actor.email);
  await page.getByLabel("Password", { exact: true }).fill(fixtures.password);
  const response: Promise<Response> = page.waitForResponse(
    (value) => value.url() === apiOrigin + "/auth/login" && value.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  expect((await response).status()).toBe(200);
  await expect(page.getByRole("heading", { name: "You're signed in" })).toBeVisible();
}

export async function createOrganization(page: Page, name: string): Promise<string> {
  await page.getByLabel("Organization name", { exact: true }).fill(name);
  const response: Promise<Response> = page.waitForResponse(
    (value) => value.url() === apiOrigin + "/tenants" && value.request().method() === "POST",
  );
  await page.getByRole("button", { name: "Create organization", exact: true }).click();
  const result: Response = await response;
  expect(result.status()).toBe(201);
  expect(result.headers()["access-control-allow-origin"]).toBe("http://localhost:3000");
  expect(result.headers()["access-control-allow-credentials"]).toBe("true");
  expect(result.headers()["cache-control"]).toBe("no-store");
  const body: { code: number; data: { tenant: { id: string } } } = await result.json();
  expect(body.code).toBe(1001);
  await expect(page).toHaveURL("/organizations/" + body.data.tenant.id);
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
  return body.data.tenant.id;
}

export async function backToList(page: Page): Promise<void> {
  await page.getByRole("link", { name: "Back to organizations" }).click();
  await expect(page.getByLabel("Organization name", { exact: true })).toBeVisible();
  await expect(page.getByText("Loading organizations…", { exact: true })).toBeHidden();
}
