import { expect, type Locator, type Page, type Response } from "@playwright/test";
import { apiOrigin } from "../fixtures/runtime";
import type { Organization } from "../fixtures/test";

export class OrganizationsPage {
  readonly main: Locator;
  readonly name: Locator;
  readonly createButton: Locator;
  readonly form: Locator;
  readonly list: Locator;
  readonly cards: Locator;
  constructor(readonly page: Page) {
    this.main = page.getByRole("main");
    this.name = page.getByLabel("Organization name", { exact: true });
    this.createButton = page.getByRole("button", { name: "Create organization", exact: true });
    this.form = page.locator("form").filter({ has: this.name });
    this.list = page.getByRole("region", { name: "Your organizations", exact: true });
    this.cards = this.list.getByRole("listitem");
  }
  async goto(): Promise<void> {
    const response: Promise<Response> = this.listRequest();
    await this.page.goto("/organizations");
    expect((await response).status()).toBe(200);
    await expect(this.name).toBeVisible();
    await expect(this.list.getByText("Loading organizations…", { exact: true })).toBeHidden();
  }
  async create(name: string): Promise<{ organization: Organization; response: Response }> {
    await this.name.fill(name);
    const pending: Promise<Response> = this.page.waitForResponse(
      (value) => value.url() === apiOrigin + "/tenants" && value.request().method() === "POST",
    );
    await this.createButton.click();
    const response: Response = await pending;
    expect(response.status()).toBe(201);
    const body: { code: number; data: { tenant: Organization } } = await response.json();
    expect(body.code).toBe(1001);
    await this.expectWorkspace(body.data.tenant);
    return { organization: body.data.tenant, response };
  }
  async expectWorkspace(organization: Organization): Promise<void> {
    await expect(this.page).toHaveURL("/organizations/" + organization.id);
    await expect(this.main.getByRole("heading", { name: organization.name, exact: true })).toBeVisible();
    await expect(this.main.getByText(organization.id, { exact: true })).toBeVisible();
    await expect(this.main.getByText("Loading organization…", { exact: true })).toBeHidden();
  }
  async open(organization: Organization): Promise<void> {
    await this.main.getByRole("link", { name: "Open " + organization.name, exact: true }).click();
    await this.expectWorkspace(organization);
  }
  async backToList(): Promise<void> {
    const response: Promise<Response> = this.listRequest();
    await this.main.getByRole("link", { name: "Back to organizations" }).click();
    expect((await response).status()).toBe(200);
    await expect(this.name).toBeVisible();
    await expect(this.list.getByText("Loading organizations…", { exact: true })).toBeHidden();
  }
  private listRequest(): Promise<Response> {
    return this.page.waitForResponse(
      (value) => value.url().startsWith(apiOrigin + "/tenants?") && value.request().method() === "GET",
    );
  }
}
