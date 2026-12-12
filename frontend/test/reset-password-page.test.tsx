import * as React from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { PageModule } from "./support/contracts";
import { subject } from "./support/subject";
import { apiOrigin, jsonResponse, token } from "./support/responses";

describe("Reset-password screen", () => {
  let Page: PageModule["default"];
  let fetcher: Mock<typeof fetch>;
  beforeEach(async () => {
    Page = (await subject<PageModule>("components/auth/reset-password-page.tsx")).default;
    fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetcher);
    window.history.replaceState({ keep: true }, "", "/auth/reset-password?tracking=ignored#token=" + token);
    vi.spyOn(Storage.prototype, "setItem");
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  function form(): HTMLFormElement {
    return screen.getByRole("button", { name: /reset password|resetting/i }).closest("form")!;
  }
  function fill(password: string = "Allowed-7391!", confirmation: string = password): void {
    fireEvent.change(screen.getByLabelText(/^new password$/i), { target: { value: password } });
    fireEvent.change(screen.getByLabelText(/^confirm new password$/i), { target: { value: confirmation } });
  }
  function noProofExposure(): void {
    expect(window.location.hash).toBe("");
    expect(window.location.search).toBe("");
    expect(document.body.innerHTML).not.toContain(token);
    expect(Storage.prototype.setItem).not.toHaveBeenCalled();
    expect(console.log).not.toHaveBeenCalled();
    expect(console.warn).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  }
  it("scrubs proof before any request and offers two independent new-password inputs", () => {
    render(<Page apiOrigin={apiOrigin} />);
    expect(window.history.state).toEqual({ keep: true });
    expect(fetcher).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/^new password$/i)).toHaveAttribute("autocomplete", "new-password");
    expect(screen.getByLabelText(/^confirm new password$/i)).toHaveAttribute("type", "password");
    fill("Allowed-7391!", "Different-7391!");
    expect(screen.getByLabelText(/^confirm new password$/i)).toHaveValue("Different-7391!");
    noProofExposure();
  });
  it("keeps proof through StrictMode, submits exact JSON once and clears secrets after success", async () => {
    const password: string = "  Exact-7391!\u{1f600}  ";
    fetcher.mockImplementationOnce(async (url, options) => {
      noProofExposure();
      expect(url).toBe(apiOrigin + "/auth/password-reset/confirm");
      expect(JSON.parse(String(options?.body))).toEqual({ token, password });
      return jsonResponse(200, 1001);
    });
    render(
      <React.StrictMode>
        <Page apiOrigin={apiOrigin} />
      </React.StrictMode>,
    );
    expect(fetcher).not.toHaveBeenCalled();
    fill(password);
    await userEvent.setup().click(screen.getByRole("button", { name: /^reset password$/i }));
    expect(await screen.findByRole("heading", { name: /^password reset$/i })).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent(/previous sessions have ended/i);
    expect(screen.getByRole("link", { name: /^sign in$/i })).toHaveAttribute("href", "/auth/login");
    expect(screen.queryByLabelText(/^new password$/i)).not.toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(document.body.innerHTML).not.toContain(password);
    noProofExposure();
  });
  it.each(["", "#token=bad", "#token=" + token + "&token=" + token])(
    "offers recovery for missing/malformed proof %#",
    (hash: string) => {
      window.history.replaceState(null, "", "/auth/reset-password" + hash);
      render(<Page apiOrigin={apiOrigin} />);
      expect(screen.getByRole("alert")).toHaveTextContent(/missing|malformed/i);
      expect(screen.queryByLabelText(/^new password$/i)).not.toBeInTheDocument();
      expect(screen.getByRole("link", { name: /request a new reset link/i })).toHaveAttribute(
        "href",
        "/auth/forgot-password",
      );
      expect(fetcher).not.toHaveBeenCalled();
      noProofExposure();
    },
  );
  it("blocks requests when history scrubbing fails", () => {
    vi.spyOn(window.history, "replaceState").mockImplementation(() => {
      throw new DOMException("history blocked");
    });
    render(<Page apiOrigin={apiOrigin} />);
    expect(screen.getByRole("alert")).toHaveTextContent(/unable to prepare/i);
    expect(screen.queryByLabelText(/^new password$/i)).not.toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each(["short", "a".repeat(129), "Allowed-7391!\ud800"])(
    "stops invalid password input before fetching %#",
    async (password: string) => {
      render(<Page apiOrigin={apiOrigin} />);
      fill(password);
      await act(async () => {
        fireEvent.submit(form());
      });
      expect(screen.getByRole("alert")).toHaveTextContent(/8-128 valid characters/i);
      expect(fetcher).not.toHaveBeenCalled();
    },
  );
  it("stops mismatched passwords and clears the local error when editing", async () => {
    render(<Page apiOrigin={apiOrigin} />);
    fill("Allowed-7391!", "Different-7391!");
    await act(async () => {
      fireEvent.submit(form());
    });
    expect(screen.getByRole("alert")).toHaveTextContent(/do not match/i);
    expect(fetcher).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/^new password$/i), { target: { value: "Different-7391!" } });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
  it("preserves proof after ambiguous 400/2001 so a corrected password can succeed", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(400, 2001)).mockResolvedValueOnce(jsonResponse(200, 1001));
    render(<Page apiOrigin={apiOrigin} />);
    fill();
    await act(async () => {
      fireEvent.submit(form());
    });
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent(/password.*link/i);
    expect(screen.getByLabelText(/^new password$/i)).toHaveValue("");
    expect(screen.getByLabelText(/^confirm new password$/i)).toHaveValue("");
    fill("Corrected-7391!");
    await act(async () => {
      fireEvent.submit(form());
    });
    expect(screen.getByRole("heading", { name: /^password reset$/i })).toBeVisible();
    expect(JSON.parse(String(fetcher.mock.calls[1][1]?.body))).toEqual({ token, password: "Corrected-7391!" });
    noProofExposure();
  });
  it.each(["network", "overload"] as const)(
    "shows one safe error, retains proof and permits explicit retry after %s",
    async (kind) => {
      if (kind === "network") {
        fetcher.mockRejectedValueOnce(new Error("private " + token));
      } else {
        fetcher.mockResolvedValueOnce(jsonResponse(503, 3002));
      }
      fetcher.mockResolvedValueOnce(jsonResponse(200, 1001));
      render(<Page apiOrigin={apiOrigin} />);
      fill();
      await act(async () => {
        fireEvent.submit(form());
      });
      expect(screen.getAllByRole("alert")).toHaveLength(1);
      expect(document.body.textContent).not.toContain("private");
      expect(fetcher).toHaveBeenCalledOnce();
      if (kind === "network") {
        expect(screen.getByText(/previous submission completed/i)).toBeVisible();
      }
      fill();
      await act(async () => {
        fireEvent.submit(form());
      });
      expect(screen.getByRole("heading", { name: /^password reset$/i })).toBeVisible();
      noProofExposure();
    },
  );
  it("honors Retry-After without automatically replaying a password change", async () => {
    vi.useFakeTimers();
    fetcher.mockResolvedValueOnce(
      jsonResponse(429, 2008, null, { meta: { retryAfterSeconds: 3 } }, { "Retry-After": "3" }),
    );
    render(<Page apiOrigin={apiOrigin} />);
    fill();
    await act(async () => {
      fireEvent.submit(form());
    });
    expect(screen.getByRole("button", { name: /^reset password$/i })).toBeDisabled();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
    });
    expect(screen.getByRole("button", { name: /^reset password$/i })).toBeEnabled();
    expect(fetcher).toHaveBeenCalledOnce();
    noProofExposure();
  });
  it("blocks duplicate submissions, aborts on unmount and cannot recover proof on remount", async () => {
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
    expect(screen.getByLabelText(/^new password$/i)).toBeDisabled();
    const signal: AbortSignal | null | undefined = fetcher.mock.calls[0][1]?.signal;
    view.unmount();
    expect(signal?.aborted).toBe(true);
    await act(async () => undefined);
    render(<Page apiOrigin={apiOrigin} />);
    expect(screen.queryByLabelText(/^new password$/i)).not.toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent(/missing|malformed/i);
    noProofExposure();
  });
});
