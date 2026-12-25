import { isLocalDatabaseConfigured } from "@/lib/db";
import {
  createSupabaseServerClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";
import type { CurrentUser, UserRole } from "@/lib/access";
import { getLocalCurrentUser } from "@/lib/local-auth";
import { cache } from "react";

export type { CurrentUser, UserRole } from "@/lib/access";

export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  if (isLocalDatabaseConfigured()) {
    try {
      return await getLocalCurrentUser();
    } catch (error) {
      console.error("Unable to load local current user:", error);
      return null;
    }
  }

  if (!isSupabaseConfigured()) return null;
  const supabase = await createSupabaseServerClient();
  if (!supabase) return null;
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data, error } = await supabase
    .from("profiles")
    .select("id,full_name,email,active,user_roles(roles(code))")
    .eq("id", user.id)
    .single();
  if (error || !data?.active) {
    if (error) console.error("Unable to load current user:", error.message);
    return null;
  }
  const assignments = data.user_roles as Array<{
    roles: Array<{ code: UserRole }> | null;
  }> | null;
  return {
    id: data.id,
    name: data.full_name,
    email: data.email,
    roles: (assignments ?? [])
      .flatMap((assignment) => assignment.roles?.map((role) => role.code) ?? [])
      .filter((role): role is UserRole => Boolean(role)),
  };
});
