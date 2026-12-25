import { AuthForm } from "@/components/auth-form";
import { isLocalDatabaseConfigured } from "@/lib/db";
import { getCurrentUser } from "@/lib/current-user";
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await getCurrentUser()) redirect("/");
  return (
    <div className="auth-layout">
      <AuthForm local={isLocalDatabaseConfigured()} />
    </div>
  );
}
