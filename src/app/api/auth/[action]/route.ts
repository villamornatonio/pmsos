import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { isLocalDatabaseConfigured } from "@/lib/db";
import {
  LocalLoginRateLimitError,
  localLogin,
  localLogout,
  setupLocalAdmin,
} from "@/lib/local-auth";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  createSupabaseServerClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function POST(
  request: Request,
  context: { params: Promise<{ action: string }> },
) {
  const { action } = await context.params;
  if (!["login", "setup", "logout"].includes(action)) {
    return NextResponse.json({ error: "Unknown authentication operation." }, { status: 404 });
  }
  if (!isLocalDatabaseConfigured() && action !== "setup") {
    return NextResponse.json(
      { error: "Use Supabase authentication in managed mode." },
      { status: 409 },
    );
  }
  try {
    if (action === "logout") {
      await localLogout();
      return NextResponse.json({ message: "Signed out." });
    }
    const payload = (await request.json()) as Record<string, unknown>;
    const email = String(payload.email ?? "").trim();
    const password = String(payload.password ?? "");
    if (!email || !password) {
      throw new Error("Email and password are required.");
    }
    if (action === "setup") {
      const fullName = String(payload.fullName ?? "").trim();
      if (!fullName) throw new Error("Full name is required.");
      assertInstallationToken(String(payload.installationToken ?? ""));
      if (isLocalDatabaseConfigured()) {
        await setupLocalAdmin(email, fullName, password);
        await localLogin(email, password, requestClientIdentity(request));
      } else {
        await setupManagedAdmin(email, fullName, password);
      }
      return NextResponse.json({ message: "Initial administrator configured." });
    }
    const user = await localLogin(
      email,
      password,
      requestClientIdentity(request),
    );
    return NextResponse.json({ message: "Signed in.", user });
  } catch (error) {
    console.error("Local authentication failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Authentication failed." },
      {
        status:
          error instanceof LocalLoginRateLimitError
            ? error.status
            : 400,
      },
    );
  }
}

async function setupManagedAdmin(
  email: string,
  fullName: string,
  password: string,
) {
  if (!isSupabaseConfigured()) {
    throw new Error("Supabase is not configured.");
  }
  const admin = createSupabaseAdminClient();
  if (!admin) {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY is required for initial administrator setup.",
    );
  }

  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name: fullName },
  });
  if (error || !data.user) {
    throw new Error(error?.message ?? "Unable to create the administrator.");
  }

  const { error: provisionError } = await admin.rpc("provision_initial_admin", {
    p_user_id: data.user.id,
  });
  if (provisionError) {
    await admin.auth.admin.deleteUser(data.user.id);
    throw new Error(provisionError.message);
  }

  const supabase = await createSupabaseServerClient();
  if (!supabase) throw new Error("Supabase is not configured.");
  const { error: signInError } = await supabase.auth.signInWithPassword({
    email,
    password,
  });
  if (signInError) throw signInError;
}

function assertInstallationToken(candidate: string) {
  const expected = process.env.INSTALLATION_TOKEN?.trim();
  if (!expected) {
    throw new Error("Initial setup is disabled because INSTALLATION_TOKEN is not configured.");
  }
  const expectedBuffer = Buffer.from(expected);
  const candidateBuffer = Buffer.from(candidate);
  if (
    expectedBuffer.length !== candidateBuffer.length ||
    !timingSafeEqual(expectedBuffer, candidateBuffer)
  ) {
    throw new Error("The installation token is invalid.");
  }
}

function requestClientIdentity(request: Request): string {
  return (
    request.headers
      .get("x-forwarded-for")
      ?.split(",")[0]
      ?.trim() ||
    request.headers.get("x-real-ip")?.trim() ||
    "unknown"
  );
}
