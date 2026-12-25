"use client";

import Link from "next/link";
import { FormEvent, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function RecoveryForm() {
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    setMessage("");

    try {
      const email = String(new FormData(event.currentTarget).get("email"));
      const supabase = createSupabaseBrowserClient();
      const { error: resetError } = await supabase.auth.resetPasswordForEmail(
        email,
        {
          redirectTo: `${window.location.origin}/reset-password`,
        },
      );
      if (resetError) throw resetError;
      setMessage("If the account exists, a recovery link has been sent.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Recovery failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form className="auth-card" onSubmit={submit}>
      <span className="auth-badge">Account recovery</span>
      <h1>Reset your password</h1>
      <p>Enter the email address attached to your authorized account.</p>
      <label>
        Work email
        <input name="email" type="email" required autoComplete="email" />
      </label>
      {error && <div className="auth-error">{error}</div>}
      {message && <div className="auth-message">{message}</div>}
      <button className="button primary auth-submit" disabled={loading}>
        {loading ? "Sending…" : "Send recovery link"}
      </button>
      <div className="auth-footer">
        <Link href="/login">Back to sign in</Link>
      </div>
    </form>
  );
}
