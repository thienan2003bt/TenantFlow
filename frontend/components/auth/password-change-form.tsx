"use client";

import { hasValidResetPasswordLength } from "@/lib/auth/password-reset-token";
import type { ChangePasswordInput } from "@/lib/auth/types";
import { type FormEvent, useId, useState } from "react";

interface PasswordChangeFormProps {
  disabled: boolean;
  pending: boolean;
  onSubmit: (input: ChangePasswordInput) => Promise<void>;
}

interface PasswordField {
  name: string;
  label: string;
  value: string;
  autoComplete: string;
  setValue: (value: string) => void;
}

export default function PasswordChangeForm({ disabled, pending, onSubmit }: PasswordChangeFormProps) {
  const id: string = useId();

  const [currentPassword, setCurrentPassword] = useState<string>("");
  const [newPassword, setNewPassword] = useState<string>("");
  const [confirmation, setConfirmation] = useState<string>("");
  const [validationError, setValidationError] = useState<string | null>(null);

  const fields: PasswordField[] = [
    {
      name: "currentPassword",
      label: "Current password",
      value: currentPassword,
      autoComplete: "current-password",
      setValue: setCurrentPassword,
    },
    {
      name: "newPassword",
      label: "New password",
      value: newPassword,
      autoComplete: "new-password",
      setValue: setNewPassword,
    },
    {
      name: "confirmation",
      label: "Repeat new password",
      value: confirmation,
      autoComplete: "new-password",
      setValue: setConfirmation,
    },
  ];

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (disabled) {
      return;
    }

    setValidationError(null);
    if (hasValidResetPasswordLength(currentPassword) === false || hasValidResetPasswordLength(newPassword) === false) {
      setValidationError("Passwords must contain 8-128 valid characters.");
      return;
    }
    if (newPassword !== confirmation) {
      setValidationError("The new passwords do not match.");
      return;
    }
    if (currentPassword === newPassword) {
      setValidationError("Choose a different new password.");
      return;
    }

    const input: ChangePasswordInput = {
      currentPassword,
      newPassword,
    };
    setCurrentPassword("");
    setNewPassword("");
    setConfirmation("");

    await onSubmit(input);
  }

  return (
    <section aria-labelledby={`${id}-heading`}>
      <h2 id={`${id}-heading`}>Change password</h2>
      <p className="field-hint" id={`${id}-hint`}>
        Use 8-128 characters with uppercase, lowercase, a number and a symbol. Common passwords are rejected. You will
        sign in again afterward.
      </p>
      {validationError !== null && (
        <p role="alert" className="notice notice-error">
          {validationError}
        </p>
      )}

      <form onSubmit={submit} aria-busy={pending} className="auth-form">
        {fields.map((field: PasswordField) => (
          <div key={field.name} className="field">
            <label htmlFor={`${id}-${field.name}`}>{field.label}</label>
            <input
              required
              type="password"
              disabled={disabled}
              id={`${id}-${field.name}`}
              name={field.name}
              autoComplete={field.autoComplete}
              maxLength={256}
              aria-describedby={`${id}-hint`}
              value={field.value}
              onChange={(event) => {
                field.setValue(event.target.value);
                setValidationError(null);
              }}
            />
          </div>
        ))}
        <button type="submit" disabled={disabled}>
          {pending ? "Please wait ..." : "Change password"}
        </button>
      </form>
    </section>
  );
}
