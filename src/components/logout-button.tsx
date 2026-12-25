"use client";

import { LogOut } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

export function LogoutButton({ local }: { local: boolean }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);

  async function logout() {
    setPending(true);
    try {
      if (local) {
        const response = await fetch("/api/auth/logout", { method: "POST" });
        if (!response.ok) throw new Error("Unable to sign out.");
      } else {
        const { error } = await createSupabaseBrowserClient().auth.signOut();
        if (error) throw error;
      }
      router.push("/login");
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  return (
    <button
      className="nav-link logout-button"
      type="button"
      onClick={logout}
      disabled={pending}
    >
      <LogOut />
      <span>{pending ? "Signing out…" : "Sign out"}</span>
    </button>
  );
}
