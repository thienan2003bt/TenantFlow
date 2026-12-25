import * as React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { PageModule } from "./support/contracts";
import { subject } from "./support/subject";
import { apiOrigin, jsonResponse } from "./support/responses";

describe("Forgot-password screen", () => {
  let Page: PageModule["default"];
  let fetcher: Mock<typeof fetch>;
  beforeEach(async () => {
    Page = (await subject<PageModule>("components/auth/forgot-password-page.tsx")).default;
    fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetcher);
    window.history.replaceState(null, "", "/auth/forgot-password");
  });
  function form(): HTMLFormElement {
    return screen.getByRole("button", { name: /send reset|requesting/i }).closest("form")!;
  }
  function fill(): void {
    fireEvent.change(screen.getByLabelText(/^email$/i), { target: { value: "caller@example.com" } });
  }
  it("offers a labelled email-only form and sign-in navigation without fetching on mount", () => {
    render(<Page apiOrigin={apiOrigin} />);
    expect(screen.getByLabelText(/^email$/i)).toHaveAttribute("autocomplete", "email");
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /sign in/i })).toHaveAttribute("href", "/auth/login");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each(["caller@example.com", "unknown@example.com"])(
    "shows the same generic acceptance for %s",
    async (email: string) => {
      fetcher.mockResolvedValueOnce(jsonResponse(202, 1002));
      render(<Page apiOrigin={apiOrigin} />);
      fireEvent.change(screen.getByLabelText(/^email$/i), { target: { value: email } });
      await userEvent.setup().click(screen.getByRole("button", { name: /send reset/i }));
      expect(await screen.findByRole("status")).toHaveTextContent(
        "If the account is eligible, password reset instructions will be sent.",
      );
      expect(screen.getByRole("status")).not.toHaveTextContent(/private untrusted|email sent|delivered/i);
      expect(fetcher.mock.calls[0][0]).toBe(apiOrigin + "/auth/password-reset/request");
      expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({ email });
    },
  );
  it.each([
    [400, 2001, /valid email/i],
    [403, 2004, /blocked/i],
    [503, 3002, /unavailable/i],
  ] as const)("shows safe request errors for %i", async (status, code, copy) => {
    fetcher.mockResolvedValueOnce(jsonResponse(status, code));
    render(<Page apiOrigin={apiOrigin} />);
    fill();
    await act(async () => {
      fireEvent.submit(form());
    });
    expect(screen.getByRole("alert")).toHaveTextContent(copy);
    expect(document.body.textContent).not.toContain("private untrusted");
  });
  it("blocks duplicate requests and aborts on unmount", async () => {
    fetcher.mockImplementationOnce(
      (_url, options) =>
        new Promise<Response>((_resolve, reject) => {
          options?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), {
            once: true,
          });
        }),
    );
    const view: ReturnType<typeof render> = render(<Page apiOrigin={apiOrigin} />);
    fill();
    fireEvent.submit(form());
    fireEvent.submit(form());
    expect(fetcher).toHaveBeenCalledOnce();
    expect(screen.getByLabelText(/^email$/i)).toBeDisabled();
    const signal: AbortSignal | null | undefined = fetcher.mock.calls[0][1]?.signal;
    view.unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () => undefined);
  });
  it("honors Retry-After without automatically requesting another email", async () => {
    vi.useFakeTimers();
    fetcher.mockResolvedValueOnce(
      jsonResponse(429, 2008, null, { meta: { retryAfterSeconds: 3 } }, { "Retry-After": "3" }),
    );
    render(<Page apiOrigin={apiOrigin} />);
    fill();
    await act(async () => {
      fireEvent.submit(form());
    });
    expect(screen.getByRole("button", { name: /send reset/i })).toBeDisabled();
    expect(screen.getByRole("alert")).toHaveTextContent(/wait 3 seconds/i);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByRole("button", { name: /send reset/i })).toBeEnabled();
    expect(fetcher).toHaveBeenCalledOnce();
  });
  it("permits explicit retry after a safe network failure", async () => {
    fetcher.mockRejectedValueOnce(new Error("private SMTP detail")).mockResolvedValueOnce(jsonResponse(202, 1002));
    render(<Page apiOrigin={apiOrigin} />);
    fill();
    await act(async () => {
      fireEvent.submit(form());
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/connect/i);
    expect(document.body.textContent).not.toContain("private SMTP");
    expect(fetcher).toHaveBeenCalledOnce();
    await act(async () => {
      fireEvent.submit(form());
    });
    expect(screen.getByRole("status")).toHaveTextContent(/eligible/i);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
