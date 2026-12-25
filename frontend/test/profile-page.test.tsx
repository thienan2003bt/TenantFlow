import * as React from "react";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import AccountPage from "../components/auth/account-page";
import type { UserProfile } from "../lib/auth/types";
import { emptyProfile, savedProfile } from "./support/profiles";
import { apiOrigin, jsonResponse, pendingUser } from "./support/responses";

describe("Account profile editor", () => {
  let fetcher: Mock<typeof fetch>;

  beforeEach(() => {
    fetcher = vi.fn<typeof fetch>().mockImplementation(async (url) => {
      if (url === apiOrigin + "/auth/me") {
        return jsonResponse(200, 1001, { user: pendingUser });
      }
      throw new Error("Unexpected request");
    });
    vi.stubGlobal("fetch", fetcher);
    vi.spyOn(Storage.prototype, "getItem");
    vi.spyOn(Storage.prototype, "setItem");
  });

  function region(): HTMLElement {
    return screen.getByRole("region", { name: /^profile$/i });
  }
  function save(): HTMLElement {
    return within(region()).getByRole("button", { name: /^save changes$|please wait/i });
  }
  function form(): HTMLFormElement {
    return screen.getByLabelText(/^first name$/i).closest("form")!;
  }
  function edit(label: string, value: string): void {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  async function click(name: RegExp): Promise<void> {
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name }));
    });
  }
  async function submit(): Promise<void> {
    await act(async () => {
      fireEvent.submit(form());
    });
  }
  async function show(): Promise<ReturnType<typeof render>> {
    const page: ReturnType<typeof render> = render(<AccountPage apiOrigin={apiOrigin} />);
    await screen.findByText(pendingUser.email);
    return page;
  }
  async function open(profile: UserProfile = savedProfile): Promise<ReturnType<typeof render>> {
    const page: ReturnType<typeof render> = await show();
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, { profile }));
    await click(/^edit profile$/i);
    return page;
  }

  it("loads only on explicit edit and supports pending accounts without browser storage", async () => {
    await show();
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(screen.queryByLabelText("First name")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: /verify your email/i })).toBeVisible();
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, { profile: savedProfile }));
    await click(/^edit profile$/i);
    expect(fetcher.mock.calls[1][0]).toBe(apiOrigin + "/profile");
    expect(screen.getByLabelText("First name")).toHaveValue("An");
    expect(screen.getByLabelText("Last name")).toHaveValue("Trieu");
    expect(screen.getByLabelText("Bio")).toHaveValue("Hello 👋");
    expect(screen.getByText("An Trieu")).toBeVisible();
    expect(save()).toBeDisabled();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    expect(screen.queryByText(/expectedRevision|revision:/i)).not.toBeInTheDocument();
    expect(Storage.prototype.getItem).not.toHaveBeenCalled();
    expect(Storage.prototype.setItem).not.toHaveBeenCalled();
  });

  it("does not render private profile controls without authentication", async () => {
    fetcher.mockResolvedValueOnce(jsonResponse(401, 2003));
    render(<AccountPage apiOrigin={apiOrigin} />);
    expect(await screen.findByRole("link", { name: /^sign in$/i })).toBeVisible();
    expect(screen.queryByRole("region", { name: /^profile$/i })).not.toBeInTheDocument();
  });

  it("creates a meaningful profile from revision zero and uses the account email as fallback", async () => {
    await open(emptyProfile);
    expect(within(region()).getByText(pendingUser.email)).toBeVisible();
    expect(save()).toBeDisabled();
    edit("First name", "  An 😀  ");
    expect(save()).toBeEnabled();
    fetcher.mockResolvedValueOnce(
      jsonResponse(200, 1001, {
        profile: { ...savedProfile, firstName: "An 😀", lastName: null, bio: null, revision: 1 },
      }),
    );
    await click(/^save changes$/i);
    expect(JSON.parse(String(fetcher.mock.calls[2][1]?.body))).toEqual({ expectedRevision: 0, firstName: "An 😀" });
    expect(screen.getByRole("status")).toHaveTextContent("Profile saved.");
    expect(screen.getByLabelText("First name")).toHaveValue("An 😀");
    expect(save()).toBeDisabled();
  });

  it("saves only canonical changes, handles explicit clears and removes stale success on later edits", async () => {
    await open();
    edit("First name", "  Updated  ");
    edit("Bio", "");
    fetcher.mockResolvedValueOnce(
      jsonResponse(200, 1001, {
        profile: { ...savedProfile, firstName: "Updated", bio: null, revision: 4 },
      }),
    );
    await submit();
    expect(JSON.parse(String(fetcher.mock.calls[2][1]?.body))).toEqual({
      expectedRevision: 3,
      firstName: "Updated",
      bio: null,
    });
    expect(screen.getByRole("status")).toHaveTextContent("Profile saved.");
    expect(screen.getByLabelText("First name")).toHaveValue("Updated");
    expect(save()).toBeDisabled();
    edit("Last name", "Next");
    expect(screen.queryByText("Profile saved.")).not.toBeInTheDocument();
    expect(save()).toBeEnabled();
    fetcher.mockResolvedValueOnce(
      jsonResponse(200, 1001, {
        profile: { ...savedProfile, firstName: "Updated", lastName: "Next", bio: null, revision: 5 },
      }),
    );
    await submit();
    expect(JSON.parse(String(fetcher.mock.calls[3][1]?.body))).toEqual({ expectedRevision: 4, lastName: "Next" });
  });

  it("preserves an unrelated password draft and the current session after saving a profile", async () => {
    await open();
    edit("Current password", "Current-7391!");
    edit("New password", "Replacement-8426!");
    edit("Repeat new password", "Replacement-8426!");
    edit("Bio", "New bio");
    fetcher.mockResolvedValueOnce(
      jsonResponse(200, 1001, { profile: { ...savedProfile, bio: "New bio", revision: 4 } }),
    );
    await submit();
    expect(screen.getByRole("status")).toHaveTextContent("Profile saved.");
    expect(screen.getByLabelText("Current password")).toHaveValue("Current-7391!");
    expect(screen.getByLabelText("New password")).toHaveValue("Replacement-8426!");
    expect(screen.getByLabelText("Repeat new password")).toHaveValue("Replacement-8426!");
    expect(screen.getByRole("button", { name: /^sign out$/i })).toBeVisible();
    expect(screen.queryByRole("link", { name: /^sign in$/i })).not.toBeInTheDocument();
    expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
      apiOrigin + "/auth/me",
      apiOrigin + "/profile",
      apiOrigin + "/profile",
    ]);
  });

  it("suppresses a canonical no-op even when the form is submitted directly", async () => {
    await open();
    edit("First name", "  An  ");
    expect(save()).toBeDisabled();
    await submit();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each([
    { label: "First name", value: "😀".repeat(101), message: /first name.*100/i },
    { label: "Last name", value: "An\u2028Trieu", message: /unsupported characters/i },
    { label: "Bio", value: "😀".repeat(501), message: /bio.*500/i },
    { label: "Bio", value: "\ud800", message: /unsupported characters/i },
  ])("validates $label before PATCH without exposing password instructions", async ({ label, value, message }) => {
    await open();
    edit(label, value);
    await submit();
    expect(screen.getByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("alert")).not.toHaveTextContent(/password/i);
    expect(fetcher).toHaveBeenCalledTimes(2);
    edit(label, "Corrected");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("cancels local edits and explicitly reads fresh state when reopened", async () => {
    await open();
    edit("First name", "Discard me");
    await click(/^cancel$/i);
    expect(screen.queryByLabelText("First name")).not.toBeInTheDocument();
    expect(fetcher).toHaveBeenCalledTimes(2);
    fetcher.mockResolvedValueOnce(
      jsonResponse(200, 1001, { profile: { ...savedProfile, firstName: "Fresh", revision: 4 } }),
    );
    await click(/^edit profile$/i);
    expect(screen.getByLabelText("First name")).toHaveValue("Fresh");
    expect(save()).toBeDisabled();
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("preserves a conflicting draft and error during edits, then reloads explicitly before saving", async () => {
    await open();
    edit("First name", "My draft");
    fetcher.mockResolvedValueOnce(jsonResponse(409, 2009));
    await submit();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent(/changed elsewhere/i);
    expect(screen.getByLabelText("First name")).toHaveValue("My draft");
    expect(save()).toBeDisabled();
    expect(screen.getByText("Reload replaces your local edits.")).toBeVisible();
    edit("First name", "Keep editing");
    expect(screen.getByRole("alert")).toHaveTextContent(/changed elsewhere/i);
    await submit();
    expect(fetcher).toHaveBeenCalledTimes(3);
    fetcher.mockResolvedValueOnce(jsonResponse(503, 3002));
    await click(/reload saved profile/i);
    expect(screen.getByLabelText("First name")).toHaveValue("Keep editing");
    expect(save()).toBeDisabled();
    fetcher.mockResolvedValueOnce(
      jsonResponse(200, 1001, { profile: { ...savedProfile, firstName: "Other tab", revision: 4 } }),
    );
    await click(/reload saved profile/i);
    expect(screen.getByLabelText("First name")).toHaveValue("Other tab");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    edit("First name", "My final edit");
    fetcher.mockResolvedValueOnce(
      jsonResponse(200, 1001, { profile: { ...savedProfile, firstName: "My final edit", revision: 5 } }),
    );
    await submit();
    expect(JSON.parse(String(fetcher.mock.calls[5][1]?.body))).toEqual({
      expectedRevision: 4,
      firstName: "My final edit",
    });
  });

  it.each([
    { status: 500, code: 3001 },
    { status: 503, code: 3002 },
    { status: 0, code: 0 },
    { status: 200, code: 1001 },
  ])(
    "preserves the draft and pauses uncertain writes after $status without false success or retries",
    async ({ status, code }) => {
      await open();
      edit("Bio", "Unsaved draft");
      if (status === 0) {
        fetcher.mockRejectedValueOnce(new Error("private transport detail"));
      } else {
        fetcher.mockResolvedValueOnce(jsonResponse(status, code));
      }
      await submit();
      expect(screen.getByRole("alert")).toHaveTextContent(/could not confirm the save result/i);
      expect(screen.getByRole("alert")).not.toHaveTextContent(/private/i);
      expect(screen.getByLabelText("Bio")).toHaveValue("Unsaved draft");
      expect(save()).toBeDisabled();
      expect(screen.queryByText("Profile saved.")).not.toBeInTheDocument();
      await submit();
      expect(fetcher).toHaveBeenCalledTimes(3);
    },
  );

  it.each([
    [400, 2001],
    [403, 2004],
  ] as const)("preserves the editable draft and identity after HTTP %i", async (status, code) => {
    await open();
    edit("Bio", "Keep this draft");
    fetcher.mockResolvedValueOnce(jsonResponse(status, code));
    await submit();
    expect(screen.getByLabelText("Bio")).toHaveValue("Keep this draft");
    expect(screen.getByRole("alert")).not.toHaveTextContent(/private untrusted|password/i);
    expect(save()).toBeEnabled();
    expect(screen.getByRole("button", { name: /^sign out$/i })).toBeVisible();
  });

  it("offers a retry after an initial read failure without displaying an empty editor", async () => {
    await show();
    fetcher.mockResolvedValueOnce(jsonResponse(503, 3002));
    await click(/^edit profile$/i);
    expect(screen.getByRole("alert")).toHaveTextContent(/unavailable/i);
    expect(screen.queryByLabelText("First name")).not.toBeInTheDocument();
    fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, { profile: savedProfile }));
    await click(/^edit profile$/i);
    expect(screen.getByLabelText("First name")).toHaveValue("An");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each(["load", "save", "logout", "logout-all", "password-change"] as const)(
    "clears private editor state when authentication is lost during %s",
    async (operation) => {
      await open();
      edit("Bio", "Private draft");
      fetcher.mockResolvedValueOnce(jsonResponse(401, 2003));
      if (operation === "load") {
        await click(/reload saved profile/i);
      } else if (operation === "save") {
        await submit();
      } else if (operation === "logout") {
        await click(/^sign out$/i);
      } else if (operation === "logout-all") {
        await click(/^sign out everywhere$/i);
      } else {
        edit("Current password", "Current-7391!");
        edit("New password", "Replacement-8426!");
        edit("Repeat new password", "Replacement-8426!");
        await click(/^change password$/i);
      }
      expect(screen.getByRole("alert")).toHaveTextContent(/sign in/i);
      expect(screen.getByRole("link", { name: /^sign in$/i })).toBeVisible();
      expect(screen.queryByRole("region", { name: /^profile$/i })).not.toBeInTheDocument();
      expect(document.body.innerHTML).not.toContain("Private draft");
      expect(screen.queryByText("Profile saved.")).not.toBeInTheDocument();
      fetcher.mockResolvedValueOnce(jsonResponse(200, 1001, { user: pendingUser }));
      await click(/check again/i);
      expect(screen.getByRole("button", { name: /^edit profile$/i })).toBeVisible();
      expect(screen.queryByLabelText("Bio")).not.toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    },
  );

  it("locks all profile inputs and competing account actions until a save completes", async () => {
    await open();
    edit("First name", "Submitted");
    let finish!: (response: Response) => void;
    fetcher.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    try {
      await submit();
      expect(save()).toBeDisabled();
      for (const label of [
        "First name",
        "Last name",
        "Bio",
        "Current password",
        "New password",
        "Repeat new password",
      ]) {
        expect(screen.getByLabelText(label)).toBeDisabled();
      }
      for (const name of [/^sign out$/i, /^sign out everywhere$/i, /^change password$/i, /reload saved profile/i]) {
        expect(screen.getByRole("button", { name })).toBeDisabled();
      }
      const user: ReturnType<typeof userEvent.setup> = userEvent.setup();
      await user.type(screen.getByLabelText("First name"), "Lost edit");
      expect(screen.getByLabelText("First name")).toHaveValue("Submitted");
      await submit();
      expect(fetcher).toHaveBeenCalledTimes(3);
    } finally {
      await act(async () => {
        finish(jsonResponse(200, 1001, { profile: { ...savedProfile, firstName: "Submitted", revision: 4 } }));
      });
    }
    expect(screen.getByRole("status")).toHaveTextContent("Profile saved.");
  });

  it("shares profile read admission with logout and restores controls after failure", async () => {
    await show();
    let finish!: (response: Response) => void;
    fetcher.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          finish = resolve;
        }),
    );
    try {
      await click(/^edit profile$/i);
      expect(screen.getByRole("button", { name: /loading profile/i })).toBeDisabled();
      expect(screen.getByRole("button", { name: /^sign out$/i })).toBeDisabled();
      await click(/^sign out$/i);
      expect(fetcher).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => {
        finish(jsonResponse(503, 3002));
      });
    }
    expect(screen.getByRole("button", { name: /^edit profile$/i })).toBeEnabled();
    expect(screen.getByRole("button", { name: /^sign out$/i })).toBeEnabled();
  });

  it.each(["load", "save"] as const)(
    "shares a %s cooldown with all account actions and permits an explicit retry after expiry",
    async (operation) => {
      await open();
      edit("Bio", "Keep draft");
      vi.useFakeTimers();
      fetcher.mockResolvedValueOnce(
        jsonResponse(429, 2008, null, { meta: { retryAfterSeconds: 2 } }, { "Retry-After": "2" }),
      );
      if (operation === "load") {
        await click(/reload saved profile/i);
      } else {
        await submit();
      }
      expect(screen.getByRole("alert")).toHaveTextContent(/2 seconds/i);
      expect(screen.getByLabelText("Bio")).toHaveValue("Keep draft");
      expect(save()).toBeDisabled();
      expect(screen.getByRole("button", { name: /^sign out$/i })).toBeDisabled();
      expect(screen.getByRole("button", { name: /^change password$/i })).toBeDisabled();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2000);
      });
      expect(screen.getByRole("alert")).toHaveTextContent(/try again now/i);
      expect(save()).toBeEnabled();
      expect(fetcher).toHaveBeenCalledTimes(3);
      fetcher.mockResolvedValueOnce(
        jsonResponse(200, 1001, { profile: { ...savedProfile, bio: "Keep draft", revision: 4 } }),
      );
      await submit();
      expect(screen.getByRole("status")).toHaveTextContent("Profile saved.");
    },
  );

  it.each(["load", "save"] as const)(
    "aborts pending profile %s work on unmount and ignores late responses",
    async (operation) => {
      const page: ReturnType<typeof render> = await open();
      let finish!: (response: Response) => void;
      fetcher.mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            finish = resolve;
          }),
      );
      if (operation === "load") {
        await click(/reload saved profile/i);
      } else {
        edit("Bio", "Private pending draft");
        await submit();
      }
      const signal: AbortSignal = fetcher.mock.calls[2][1]!.signal!;
      expect(signal.aborted).toBe(false);
      page.unmount();
      expect(signal.aborted).toBe(true);
      await act(async () => {
        finish(jsonResponse(200, 1001, { profile: { ...savedProfile, bio: "Late response", revision: 4 } }));
      });
      expect(document.body.innerHTML).not.toContain("Private pending draft");
      expect(document.body.innerHTML).not.toContain("Late response");
      expect(screen.queryByText("Profile saved.")).not.toBeInTheDocument();
    },
  );
});
