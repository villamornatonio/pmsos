"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function ResetPasswordForm() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    setMessage("");

    try {
      const form = new FormData(event.currentTarget);
      const password = String(form.get("password") ?? "");
      const confirmation = String(form.get("confirmation") ?? "");
      if (password !== confirmation) {
        throw new Error("The password confirmation does not match.");
      }

      const supabase = createSupabaseBrowserClient();
      const {
        data: { session },
        error: sessionError,
      } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      if (!session) {
        throw new Error("The recovery link is invalid or has expired.");
      }

      const { error: updateError } = await supabase.auth.updateUser({
        password,
      });
      if (updateError) throw updateError;
      setMessage("Password updated. Redirecting to sign in…");
      await supabase.auth.signOut();
      router.replace("/login");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Recovery failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form className="auth-card" onSubmit={submit}>
      <span className="auth-badge">Secure recovery</span>
      <h1>Choose a new password</h1>
      <p>Use at least 10 characters for your operations account.</p>
      <label>
        New password
        <input
          name="password"
          type="password"
          required
          minLength={10}
          autoComplete="new-password"
        />
      </label>
      <label>
        Confirm password
        <input
          name="confirmation"
          type="password"
          required
          minLength={10}
          autoComplete="new-password"
        />
      </label>
      {error && <div className="auth-error">{error}</div>}
      {message && <div className="auth-message">{message}</div>}
      <button className="button primary auth-submit" disabled={loading}>
        {loading ? "Updating…" : "Update password"}
      </button>
      <div className="auth-footer">
        <Link href="/login">Back to sign in</Link>
      </div>
    </form>
  );
}
