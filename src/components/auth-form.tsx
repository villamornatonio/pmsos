"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function AuthForm({
  setup = false,
  local = false,
}: {
  setup?: boolean;
  local?: boolean;
}) {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setMessage("");
    setLoading(true);

    try {
      const form = new FormData(event.currentTarget);
      const email = String(form.get("email"));
      const password = String(form.get("password"));
      const fullName = String(form.get("fullName") ?? "");
      const installationToken = String(form.get("installationToken") ?? "");
      if (setup || local) {
        const response = await fetch(`/api/auth/${setup ? "setup" : "login"}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            email,
            password,
            fullName,
            installationToken,
          }),
        });
        const result = (await response.json()) as { error?: string };
        if (!response.ok) throw new Error(result.error ?? "Authentication failed.");
        router.push("/");
        router.refresh();
        return;
      }
      const supabase = createSupabaseBrowserClient();

      const { error: signInError } = await supabase.auth.signInWithPassword({
        email,
        password,
      });
      if (signInError) throw signInError;
      router.push("/");
      router.refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Authentication failed.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form className="auth-card" onSubmit={submit}>
      <span className="auth-badge">{setup ? "Secure setup" : "Welcome back"}</span>
      <h1>{setup ? "Create the first administrator" : "Sign in to Forage"}</h1>
      <p>
        {setup
          ? "Enter the server-generated installation token. Setup closes after an administrator exists."
          : local
            ? "Sign in with your authorized local operations account."
            : "Use your authorized operations account to continue."}
      </p>
      {setup && (
        <>
          <label>
            Installation token
            <input
              name="installationToken"
              type="password"
              required
              autoComplete="off"
            />
          </label>
          <label>
            Full name
            <input name="fullName" type="text" required autoComplete="name" />
          </label>
        </>
      )}
      <label>
        Work email
        <input name="email" type="email" required autoComplete="email" />
      </label>
      <label>
        Password
        <input
          name="password"
          type="password"
          required
          minLength={10}
          autoComplete={setup ? "new-password" : "current-password"}
        />
      </label>
      {error && <div className="auth-error">{error}</div>}
      {message && <div className="auth-message">{message}</div>}
      <button className="button primary auth-submit" disabled={loading}>
        {loading ? "Please wait…" : setup ? "Create administrator" : "Sign in"}
      </button>
      <div className="auth-footer">
        <Link href={setup ? "/login" : "/setup"}>
          {setup ? "Already configured? Sign in" : "First installation? Secure setup"}
        </Link>
        {!setup && !local && <Link href="/forgot-password">Forgot password?</Link>}
      </div>
    </form>
  );
}
