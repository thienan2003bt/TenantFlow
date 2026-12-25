import * as React from "react";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { PageModule } from "./support/contracts";
import { subject } from "./support/subject";
import { apiOrigin, jsonResponse } from "./support/responses";

describe("Application-owned Nest registration screen", () => {
  let Page: PageModule["default"];
  let fetcher: Mock<typeof fetch>;
  beforeEach(async () => {
    const subjectModule: PageModule = await subject<PageModule>("components/auth/register-page.tsx");
    Page = subjectModule.default;
    fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetcher);
    window.history.replaceState(null, "", "/auth/register");
  });
  it("offers a native form and a link to the application's own sign-in page", () => {
    render(<Page apiOrigin={apiOrigin} />);
    expect(screen.getByLabelText(/^email$/i)).toHaveAttribute("type", "email");
    expect(screen.getByLabelText(/^password$/i)).toHaveAttribute("type", "password");
    expect(screen.getByLabelText(/^password$/i)).toHaveAttribute("autocomplete", "new-password");
    expect(screen.getByRole("link", { name: /sign in/i })).toHaveAttribute("href", "/auth/login");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("preserves generic registration acceptance without claiming an account or email was created", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(202, 1002));
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.type(screen.getByLabelText(/^email$/i), "caller@example.com");
    await user.type(screen.getByLabelText(/^password$/i), "  Allowed-Reg-7391!  ");
    await user.click(screen.getByRole("button", { name: /register|create account/i }));
    expect(await screen.findByRole("status")).toHaveTextContent(/request accepted/i);
    expect(screen.getByRole("status")).not.toHaveTextContent(/account created|email sent|delivered/i);
    expect(fetcher.mock.calls[0][0]).toBe(`${apiOrigin}/auth/register`);
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({
      email: "caller@example.com",
      password: "  Allowed-Reg-7391!  ",
    });
    expect(document.body.innerHTML).not.toContain("Allowed-Reg-7391!");
  });
  it("displays validation feedback while keeping backend details out of the UI", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(400, 2001));
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.type(screen.getByLabelText(/^email$/i), "caller@example.com");
    await user.type(screen.getByLabelText(/^password$/i), "Allowed-Reg-7391!");
    await user.click(screen.getByRole("button", { name: /register|create account/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/input|email|password|check/i);
    expect(screen.getByLabelText(/^password$/i)).toHaveValue("");
    expect(document.body.textContent).not.toContain("private untrusted");
  });

  it("prevents duplicate registration submissions while acceptance is pending", async () => {
    let finish!: (response: Response) => void;
    fetcher.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.type(screen.getByLabelText(/^email$/i), "caller@example.com");
    await user.type(screen.getByLabelText(/^password$/i), "Allowed-Reg-7391!");
    await user.dblClick(screen.getByRole("button", { name: /register|create account/i }));
    expect(fetcher).toHaveBeenCalledTimes(1);
    await act(async () => {
      finish(jsonResponse(202, 1002));
    });
    expect(await screen.findByRole("status")).toHaveTextContent(/request accepted/i);
  });

  it("accepts the backend's eight-character password minimum without imposing a new policy", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(202, 1002));
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.type(screen.getByLabelText(/^email$/i), "caller@example.com");
    await user.type(screen.getByLabelText(/^password$/i), "Qz9!aB7?");
    await user.click(screen.getByRole("button", { name: /register|create account/i }));
    expect(await screen.findByRole("status")).toHaveTextContent(/request accepted/i);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("does not truncate a backend-valid 128-code-point Unicode password", async () => {
    const password: string = "Aa1!" + "😀".repeat(124);
    fetcher.mockResolvedValueOnce(jsonResponse(202, 1002));
    render(<Page apiOrigin={apiOrigin} />);
    const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
    await user.type(screen.getByLabelText(/^email$/i), "caller@example.com");
    await user.click(screen.getByLabelText(/^password$/i));
    await user.paste(password);
    await user.click(screen.getByRole("button", { name: /register|create account/i }));
    expect(await screen.findByRole("status")).toHaveTextContent(/request accepted/i);
    expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body)).password).toBe(password);
  });
});
