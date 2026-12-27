import { test as base, expect, type BrowserContext, type Page } from "@playwright/test";
import { openBrowserFixtureStore } from "../../scripts/browser-fixtures.mjs";
import { OrganizationsPage } from "../pages/organizations.page";
import { frontendOrigin, runtime } from "./runtime";

export interface Actor {
  id: string;
  email: string;
  password: string;
  credential: string;
}
export interface Organization {
  id: string;
  name: string;
}
export interface Scenario {
  actor: Actor;
  createActor(options?: { verified?: boolean }): Promise<Actor>;
  createOrganization(name: string, owner?: Actor): Promise<Organization>;
}
interface FixtureStore {
  createScenario(): Promise<Scenario>;
  close(): Promise<void>;
}
interface TenantFixtures {
  scenario: Scenario;
  authenticatedPage: Page;
  organizations: OrganizationsPage;
}

/** Installs one real SessionService-issued credential into this test's isolated browser context. */
export async function authenticate(context: BrowserContext, actor: Actor): Promise<void> {
  await context.addCookies([
    { name: "tenantflow_session_dev", value: actor.credential, url: frontendOrigin, httpOnly: true, sameSite: "Lax" },
  ]);
}

export const test = base.extend<TenantFixtures, { store: FixtureStore }>({
  store: [
    async ({}, provide) => {
      if (runtime === null) {
        throw new Error("Discovery cannot execute browser fixtures. Use npm run test:browser.");
      }
      const store: FixtureStore = await openBrowserFixtureStore(runtime);
      try {
        await provide(store);
      } finally {
        await store.close();
      }
    },
    { scope: "worker" },
  ],
  scenario: async ({ store }, provide) => {
    // Every case gets fresh actors and rows. The wrapper disposes the whole database after worker teardown.
    await provide(await store.createScenario());
  },
  authenticatedPage: async ({ page, scenario }, provide) => {
    await authenticate(page.context(), scenario.actor);
    await provide(page);
  },
  organizations: async ({ authenticatedPage }, provide) => {
    await provide(new OrganizationsPage(authenticatedPage));
  },
});
export { expect };
