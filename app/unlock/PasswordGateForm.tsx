"use client";

import { useState } from "react";

import styles from "./unlock.module.css";

interface PasswordGateFormProps {
  invalidPassword: boolean;
  returnTo: string;
}

export function PasswordGateForm({
  invalidPassword,
  returnTo,
}: PasswordGateFormProps) {
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [showInvalidPassword, setShowInvalidPassword] =
    useState(invalidPassword);
  const descriptionId = showInvalidPassword
    ? "site-password-error site-password-note"
    : "site-password-note";

  return (
    <form
      action="/api/site-auth/unlock"
      className={styles.form}
      method="post"
    >
      <input name="returnTo" type="hidden" value={returnTo} />

      <label className={styles.passwordLabel} htmlFor="site-password">
        Workspace password
      </label>
      <div className={styles.passwordField}>
        <input
          aria-describedby={descriptionId}
          aria-invalid={showInvalidPassword || undefined}
          autoComplete="current-password"
          id="site-password"
          name="password"
          onChange={() => setShowInvalidPassword(false)}
          required
          type={passwordVisible ? "text" : "password"}
        />
        <button
          aria-controls="site-password"
          aria-label={passwordVisible ? "Hide password" : "Show password"}
          aria-pressed={passwordVisible}
          className={styles.passwordToggle}
          onClick={() => setPasswordVisible((visible) => !visible)}
          type="button"
        >
          {passwordVisible ? "Hide" : "Show"}
        </button>
      </div>

      {showInvalidPassword ? (
        <p className={styles.invalidPassword} id="site-password-error" role="alert">
          That password did not open the workspace. Check it and try again.
        </p>
      ) : null}

      <p className={styles.passwordNote} id="site-password-note">
        Passwords are case-sensitive.
      </p>

      <button className={styles.submitButton} type="submit">
        <span>Open workspace</span>
        <span aria-hidden="true">→</span>
      </button>
    </form>
  );
}
