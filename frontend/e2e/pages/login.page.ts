import { expect, type Page, type Response } from "@playwright/test";
import type { Actor } from "../fixtures/test";
import { apiOrigin } from "../fixtures/runtime";

export class LoginPage {
  constructor(private readonly page: Page) {}

  async signIn(actor: Actor): Promise<void> {
    await this.page.goto("/auth/login");
    await this.page.getByLabel("Email", { exact: true }).fill(actor.email);
    await this.page.getByLabel("Password", { exact: true }).fill(actor.password);
    const response: Promise<Response> = this.page.waitForResponse(
      (value) => value.url() === apiOrigin + "/auth/login" && value.request().method() === "POST",
    );
    await this.page.getByRole("button", { name: "Sign in", exact: true }).click();
    expect((await response).status()).toBe(200);
    await expect(this.page.getByRole("heading", { name: "You're signed in" })).toBeVisible();
  }
}
