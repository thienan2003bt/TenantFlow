"use client";

import { failureMessage } from "@/lib/auth/messages";
import type { AuthFailure, Outcome, ProfileDraft, ProfileFields, ProfilePatch, UserProfile } from "@/lib/auth/types";
import { buildProfilePatch, mapProfileDraft, normalizeProfileDraft } from "@/lib/profile-field";
import { type FormEvent, useId, useState } from "react";

interface ProfileEditorProps {
  email: string;
  disabled: boolean;
  pending: boolean;
  remaining: number;
  loadProfile: () => Promise<Outcome<{ profile: UserProfile }> | undefined>;
  saveProfile: (patch: ProfilePatch) => Promise<Outcome<{ profile: UserProfile }> | undefined>;
}

export default function ProfileEditor({
  email,
  disabled,
  pending,
  remaining,
  loadProfile,
  saveProfile,
}: ProfileEditorProps) {
  const id: string = useId();

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [draft, setDraft] = useState<ProfileDraft>({ firstName: "", lastName: "", bio: "" });
  const [error, setError] = useState<AuthFailure | null>(null);
  const [validation, setValidation] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [isRequiringReload, setIsRequiringReload] = useState<boolean>(false);

  const normalized: ReturnType<typeof normalizeProfileDraft> = normalizeProfileDraft(draft);
  const isDirty: boolean =
    profile !== null && (normalized.ok === false || buildProfilePatch(profile, normalized.fields) !== null);

  const displayName: string =
    profile === null ? email : [profile.firstName, profile.lastName].filter(Boolean).join(" ") || email;
  const bioLength: number = Array.from(draft.bio.replace(/\r\n?/g, "\n").trim()).length;

  let message: string | null = validation;
  if (message === null && error !== null) {
    if (error.reason === "revision-conflict") {
      message =
        "Your profile changed elsewhere. Your draft is still here. Reload the saved profile before saving again.";
    } else if (error.reason === "invalid-input") {
      message = "Check the profile fields. Names allow 100 characters each; bio allows 500.";
    } else if (error.reason === "rate-limited") {
      message = remaining > 0 ? `Too many requests. Try again in ${remaining} seconds.` : "You can try again now.";
    } else {
      message =
        isRequiringReload === true
          ? "We could not confirm the save result. Your draft is still here. Reload to check the saved values."
          : failureMessage(error);
    }
  }

  function apply(saved: UserProfile): void {
    setProfile(saved);
    setDraft(mapProfileDraft(saved));
    setError(null);
    setValidation(null);
    setIsRequiringReload(false);
  }

  async function load(): Promise<void> {
    if (disabled === true) {
      return;
    }

    setNotice(null);
    setValidation(null);
    const result: Outcome<{ profile: UserProfile }> | undefined = await loadProfile();
    if (result === undefined || (result.ok === false && result.reason === "auth-required")) {
      return;
    }
    if (result.ok === false) {
      return setError(result);
    }

    apply(result.data.profile);
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (disabled === true || isRequiringReload === true || profile === null) {
      return;
    }

    setNotice(null);
    if (normalized.ok === false) {
      return setValidation(normalized.message);
    }

    const patch: ProfilePatch | null = buildProfilePatch(profile, normalized.fields);
    if (patch === null) {
      return;
    }

    setValidation(null);
    const result: Outcome<{ profile: UserProfile }> | undefined = await saveProfile(patch);
    if (result === undefined || (result.ok === false && result.reason === "auth-required")) {
      return;
    }
    if (result.ok === false) {
      setError(result);
      setIsRequiringReload(
        ["revision-conflict", "network", "unexpected", "unavailable"].includes(result.reason) === true,
      );
      return;
    }

    apply(result.data.profile);
    setNotice("Profile saved.");
  }

  function change(field: keyof ProfileFields, value: string): void {
    setDraft((current: ProfileDraft) => ({
      ...current,
      [field]: value,
    }));
    setValidation(null);
    setNotice(null);
  }

  return (
    <section className="account-section profile-editor" aria-busy={pending} aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`}>Profile</h2>
      <p className="field-hint">Your profile is private to your account.</p>

      {message !== null && (
        <p role="alert" className="notice notice-error">
          {message}
        </p>
      )}
      {notice !== null && (
        <p role="status" className="notice notice-success">
          {notice}
        </p>
      )}

      {profile === null && (
        <button type="button" className="secondary" disabled={disabled} onClick={load}>
          {pending ? "Loading profile ..." : "Edit profile"}
        </button>
      )}
      {profile !== null && (
        <form className="auth-form" onSubmit={submit} noValidate>
          <p className="profile-name">{displayName}</p>

          <div className="profile-fields">
            {(["firstName", "lastName"] as const).map((field) => (
              <div key={field} className="field">
                <label htmlFor={`${id}-${field}`}>{field === "firstName" ? "First name" : "Last name"}</label>
                <input
                  type="text"
                  id={`${id}-${field}`}
                  name={field}
                  autoComplete={field === "firstName" ? "given-name" : "family-name"}
                  aria-describedby={`${id}-names-hint`}
                  value={draft[field]}
                  disabled={disabled}
                  onChange={(event) => change(field, event.target.value)}
                />
              </div>
            ))}
          </div>

          <p id={`${id}-names-hint`} className="field-hint">
            Optional. Up to 100 characters each.
          </p>
          <div className="field">
            <label htmlFor={`${id}-bio`}>Bio</label>
            <textarea
              id={`${id}-bio`}
              name="bio"
              rows={4}
              value={draft.bio}
              disabled={disabled}
              aria-describedby={`${id}-bio-hint`}
              onChange={(event) => change("bio", event.target.value)}
            />
            <p id={`${id}-bio-hint`} className="field-hint">
              {bioLength}/500 characters. Plain text; optional.
            </p>
          </div>

          {isRequiringReload === true && (
            <p className="notice">Your draft remains here. Reload the saved profile before saving again.</p>
          )}

          <div className="actions">
            <button type="submit" disabled={disabled || isDirty === false || isRequiringReload}>
              {pending === true ? "Please wait ..." : "Save changes"}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={disabled}
              onClick={() => {
                setProfile(null);
                setDraft({
                  firstName: "",
                  lastName: "",
                  bio: "",
                });
                setError(null);
                setValidation(null);
                setNotice(null);
                setIsRequiringReload(false);
              }}
            >
              {isRequiringReload === true ? "Close editor" : "Cancel"}
            </button>
          </div>

          <div className="field">
            <button type="button" className="secondary" disabled={disabled} onClick={load}>
              Reload saved profile
            </button>
            <p className="field-hint">Reload replaces your local edits.</p>
          </div>
        </form>
      )}
    </section>
  );
}
