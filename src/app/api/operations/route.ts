import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { isLocalDatabaseConfigured, withTransaction } from "@/lib/db";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import {
  createSupabaseServerClient,
  isSupabaseConfigured,
} from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/current-user";
import { createLocalPasswordHash } from "@/lib/local-auth";

export const runtime = "nodejs";

type Payload = Record<string, unknown>;

const allowedActions: Record<string, string[]> = {
  inventory: [
    "receive",
    "reserve",
    "release-reservation",
    "repack",
    "adjust",
    "return",
    "write-off",
    "edit",
  ],
  warehouse: ["move"],
  packaging: ["receive", "consume", "issue", "adjust"],
  "job-orders": ["create", "release", "edit", "assign", "status"],
  production: ["start", "record"],
  "quality-control": ["handover", "final", "review-variance", "correct", "submit"],
  users: ["invite", "deactivate", "activate", "assign-role"],
  settings: ["save"],
  "master-data": [
    "product",
    "category",
    "bay",
    "container-type",
    "packaging-material",
    "shift",
    "waste-category",
    "update",
  ],
};

export async function POST(request: Request) {
  const currentUser = await getCurrentUser();
  if (!currentUser) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  let payload: Payload;
  try {
    payload = asPayload(await request.json());
  } catch {
    return NextResponse.json({ error: "The request body must be valid JSON." }, { status: 400 });
  }

  try {
    const section = requiredText(payload.section, "section");
    const action = actionFor(section, payload.action, payload.qc_action);
    assertOperationAllowed(currentUser.roles, section, action);
    const operationKey =
      request.headers.get("x-operation-key")?.trim() ||
      optionalText(payload.operation_key) ||
      randomUUID();
    const rpcPayload = normalizePayload(payload, action);
    delete rpcPayload.section;
    delete rpcPayload.action;
    delete rpcPayload.operation_key;

    if (isLocalDatabaseConfigured()) {
        return postLocalOperation(
          section,
          action,
          rpcPayload,
          operationKey,
          currentUser.id,
        );
    }
    return postManagedOperation(section, action, rpcPayload, operationKey);
  } catch (error) {
    console.error("Operations request failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Operation failed." },
      { status: 400 },
    );
  }
}

async function postLocalOperation(
  section: string,
  action: string,
  payload: Payload,
  operationKey: string,
  userId: string,
) {
  try {
    const result = await withTransaction(async (client) => {
      await client.query("select set_config('app.current_user_id', $1, true)", [
        userId,
      ]);
      if (section === "users") {
        if (action === "invite") {
          const roleCode = requiredText(payload.role, "role").toUpperCase();
          const passwordHash = await createLocalPasswordHash(
            requiredText(payload.password, "password"),
          );
          const role = await client.query<{ id: number }>(
            "select id from roles where code = $1",
            [roleCode],
          );
          if (!role.rows[0]) throw new Error("User role was not found.");
          const createdId = randomUUID();
          await client.query(
            `insert into auth.users(id, email, raw_user_meta_data)
             values ($1::uuid, lower($2::text), jsonb_build_object('full_name', $3::text))`,
            [
              createdId,
              requiredText(payload.email, "email"),
              requiredText(payload.full_name, "full_name"),
            ],
          );
          await client.query(
            "update profiles set active = true where id = $1",
            [createdId],
          );
          await client.query(
            "insert into user_roles(user_id, role_id, assigned_by) values ($1, $2, $3)",
            [createdId, role.rows[0].id, userId],
          );
          await client.query(
            "insert into local_accounts(profile_id, password_hash) values ($1, $2)",
            [createdId, passwordHash],
          );
          return { message: "Local user created with the supplied temporary password." };
        }
        if (action === "deactivate" || action === "activate") {
          const active = action === "activate";
          const updated = await client.query(
            "update profiles set active = $2, updated_at = now() where id = $1 returning id",
            [requiredText(payload.user_id, "user_id"), active],
          );
          if (!updated.rows[0]) throw new Error("User was not found.");
          if (!active) {
            await client.query(
              "update local_sessions set revoked_at = now() where profile_id = $1 and revoked_at is null",
              [requiredText(payload.user_id, "user_id")],
            );
          }
          return { message: active ? "User activated." : "User deactivated." };
        }
        if (action === "assign-role") {
          const role = await client.query<{ id: number }>(
            "select id from roles where code = $1",
            [requiredText(payload.role, "role").toUpperCase()],
          );
          if (!role.rows[0]) throw new Error("User role was not found.");
          await client.query(
            `insert into user_roles(user_id, role_id, assigned_by)
             values ($1, $2, $3)
             on conflict (user_id, role_id) do nothing`,
            [requiredText(payload.user_id, "user_id"), role.rows[0].id, userId],
          );
          return { message: "Role assigned." };
        }
        throw new Error("User invitations are available only with managed Supabase authentication.");
      }
      if (section === "inventory" && action === "edit") {
        const existing = await client.query<{
          id: string;
          container_id: string;
          bay_id: string | null;
          container_type_id: string;
          notes: string | null;
        }>(
          `select id, container_id, bay_id, container_type_id, notes
           from inventory_containers
           where container_id = $1
           for update`,
          [requiredText(payload.container, "container")],
        );
        const container = existing.rows[0];
        if (!container) throw new Error("Container was not found.");

        const newContainerId = requiredText(
          payload.new_container,
          "new container number",
        );
        const bayInput = optionalText(payload.bay);
        const bay = bayInput
          ? await client.query<{ id: string }>(
              `select id from warehouse_bays
               where active
                 and (bay_number = $1 or lower(name) = lower($1))
               limit 1`,
              [bayInput],
            )
          : null;
        if (bayInput && !bay?.rows[0]) {
          throw new Error("Warehouse bay was not found.");
        }
        const typeInput = optionalText(payload.container_type);
        const containerType = typeInput
          ? await client.query<{ id: string }>(
              `select id from container_types
               where active
                 and (code = $1 or lower(name) = lower($1))
               limit 1`,
              [typeInput],
            )
          : null;
        if (typeInput && !containerType?.rows[0]) {
          throw new Error("Container type was not found.");
        }

        const updated = await client.query<{
          id: string;
          container_id: string;
          bay_id: string | null;
          container_type_id: string;
          notes: string | null;
        }>(
          `update inventory_containers
           set container_id = $2,
               bay_id = coalesce($3::uuid, bay_id),
               container_type_id = coalesce($4::uuid, container_type_id),
               notes = $5,
               version = version + 1,
               updated_at = now()
           where id = $1
           returning id, container_id, bay_id, container_type_id, notes`,
          [
            container.id,
            newContainerId,
            bay?.rows[0]?.id ?? null,
            containerType?.rows[0]?.id ?? null,
            optionalText(payload.notes) || container.notes,
          ],
        );
        await client.query(
          `insert into audit_logs(
            entity_type, entity_id, action, user_id,
            before_data, after_data, operation_key
          ) values (
            'inventory_container', $1, 'EDIT', $2,
            $3::jsonb, $4::jsonb, $5
          )`,
          [
            container.id,
            userId,
            JSON.stringify(container),
            JSON.stringify(updated.rows[0]),
            operationKey,
          ],
        );
        return {
          message: `Container updated to ${newContainerId}.`,
          container_id: updated.rows[0].container_id,
        };
      }
      const rpc =
        section === "inventory" && action === "receive"
          ? await client.query<{ result: Payload }>(
              "select receive_inventory_stock($1::jsonb, $2) result",
              [JSON.stringify(payload), operationKey],
            )
          : await client.query<{ result: Payload }>(
              "select execute_operational_action($1, $2, $3::jsonb, $4) result",
              [section, action, JSON.stringify(payload), operationKey],
            );
      return rpc.rows[0]?.result;
    });
    return NextResponse.json(result);
  } catch (error) {
    console.error("Local operation failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Operation failed." },
      { status: 400 },
    );
  }
}

async function postManagedOperation(
  section: string,
  action: string,
  payload: Payload,
  operationKey: string,
) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json(
      { error: "A database connection is required for operations." },
      { status: 503 },
    );
  }

  try {
    const supabase = await createSupabaseServerClient();
    if (!supabase) throw new Error("Supabase is not configured.");
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();
    if (userError) throw userError;
    if (!user) {
      return NextResponse.json({ error: "Authentication required." }, { status: 401 });
    }
    if (section === "users") {
      const { data: isAdmin, error: roleError } = await supabase.rpc(
        "current_user_has_role",
        { required_role: "ADMIN" },
      );
      if (roleError) throw roleError;
      if (!isAdmin) {
        return NextResponse.json(
          { error: "Administrator role required." },
          { status: 403 },
        );
      }
      return manageUser(action, payload);
    }

    const { data, error } =
      section === "inventory" && action === "receive"
        ? await supabase.rpc("receive_inventory_stock", {
            p_payload: payload,
            p_operation_key: operationKey,
          })
        : section === "inventory" && action === "edit"
          ? await supabase.rpc("edit_inventory_container", {
              p_payload: payload,
              p_operation_key: operationKey,
            })
        : await supabase.rpc("execute_operational_action", {
            p_section: section,
            p_action: action,
            p_payload: payload,
            p_operation_key: operationKey,
          });
    if (error) throw new Error(error.message);
    return NextResponse.json(data);
  } catch (error) {
    console.error("Managed operation failed:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Operation failed." },
      { status: 400 },
    );
  }
}

function normalizePayload(payload: Payload, action: string): Payload {
  const normalized = { ...payload };
  if ("value" in normalized && typeof normalized.value === "string") {
    normalized.value = parseJsonValue(normalized.value);
  }
  if (action === "repack" && "box_weights" in normalized) {
    if (typeof normalized.box_weights === "string") {
      normalized.box_weights = positiveNumberList(normalized.box_weights).map(
        (weight) => ({
          container_id: `BOX-${randomUUID().slice(0, 8).toUpperCase()}`,
          weight_kg: weight,
        }),
      );
    }
  }
  if (action === "record" && typeof normalized.containers === "string") {
    normalized.containers = parseJsonValue(normalized.containers);
  }
  if (action === "create" && typeof normalized.packaging === "string") {
    normalized.packaging = parseJsonValue(normalized.packaging);
  }
  if (action === "update" && typeof normalized.values === "string") {
    normalized.values = parseJsonValue(normalized.values);
  }
  return normalized;
}

function actionFor(
  section: string,
  requestedAction: unknown,
  qcAction: unknown,
): string {
  let action = optionalText(requestedAction);
  if (!action && section === "quality-control") {
    action = optionalText(qcAction).toLowerCase() === "final"
      ? "final"
      : "handover";
  }

  if (!action) {
    const defaults: Record<string, string> = {
      inventory: "receive",
      warehouse: "move",
      packaging: "receive",
      "job-orders": "create",
      production: "record",
      users: "invite",
      settings: "save",
    };
    action = defaults[section] ?? "";
  }
  if (!allowedActions[section]?.includes(action)) {
    throw new Error(`Unsupported ${section} operation.`);
  }
  return action;
}

function assertOperationAllowed(
  roles: string[],
  section: string,
  action: string,
) {
  const has = (...allowed: string[]) =>
    allowed.some((role) => roles.includes(role));
  let allowed = false;
  if (section === "inventory") {
    allowed =
      action === "write-off" || action === "adjust"
        ? has("ADMIN")
        : action === "edit"
          ? has("ADMIN", "WAREHOUSE")
        : action === "repack"
          ? has("ADMIN", "WAREHOUSE", "QC")
          : has("ADMIN", "WAREHOUSE");
  } else if (section === "warehouse" || section === "packaging") {
    allowed = has("ADMIN", "WAREHOUSE");
  } else if (section === "production") {
    allowed = has("ADMIN", "QC");
  } else if (section === "quality-control") {
    allowed =
      action === "review-variance"
        ? has("ADMIN", "TEAM_LEADER")
        : has("ADMIN", "QC");
  } else if (
    section === "job-orders" ||
    section === "users" ||
    section === "settings" ||
    section === "master-data"
  ) {
    allowed = has("ADMIN");
  }
  if (!allowed) {
    throw new Error("This role is not permitted to perform the operation.");
  }
}

function parseJsonValue(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    throw new Error("JSON fields must contain valid JSON.");
  }
}

function positiveNumberList(value: string): number[] {
  const weights = value.split(",").map((item) => Number(item.trim()));
  if (!weights.length || weights.some((weight) => !Number.isFinite(weight) || weight <= 0)) {
    throw new Error("Box weights must be comma-separated values greater than zero.");
  }
  return weights;
}

async function manageUser(action: string, payload: Payload) {
  const admin = createSupabaseAdminClient();
  if (!admin) {
    return NextResponse.json(
      { error: "SUPABASE_SERVICE_ROLE_KEY is required for user administration." },
      { status: 503 },
    );
  }

  if (action === "invite") {
    const email = requiredText(payload.email, "email");
    const fullName = requiredText(payload.full_name, "full_name");
    const roleCode = requiredText(payload.role, "role").toUpperCase();
    if (!["ADMIN", "WAREHOUSE", "QC", "TEAM_LEADER"].includes(roleCode)) {
      return NextResponse.json({ error: "Unknown user role." }, { status: 400 });
    }
    const { data: invited, error: inviteError } =
      await admin.auth.admin.inviteUserByEmail(email, {
        data: { full_name: fullName },
      });
    if (inviteError || !invited.user) {
      return NextResponse.json(
        { error: inviteError?.message ?? "Unable to invite the user." },
        { status: 400 },
      );
    }
    const { data: role, error: roleError } = await admin
      .from("roles")
      .select("id")
      .eq("code", roleCode)
      .single();
    if (roleError || !role) {
      await admin.auth.admin.deleteUser(invited.user.id);
      return NextResponse.json({ error: roleError?.message ?? "User role was not found." }, { status: 400 });
    }
    const { error: assignmentError } = await admin.from("user_roles").insert({
      user_id: invited.user.id,
      role_id: role.id,
    });
    if (assignmentError) {
      await admin.auth.admin.deleteUser(invited.user.id);
      return NextResponse.json({ error: assignmentError.message }, { status: 400 });
    }
    return NextResponse.json({ message: `Invitation sent to ${email}.` });
  }

  const userId = requiredText(payload.user_id, "user_id");
  if (action === "deactivate" || action === "activate") {
    const active = action === "activate";
    const { error: authError } = await admin.auth.admin.updateUserById(userId, {
      ban_duration: active ? "none" : "876000h",
    });
    if (authError) return NextResponse.json({ error: authError.message }, { status: 400 });
    const { error: profileError } = await admin
      .from("profiles")
      .update({ active })
      .eq("id", userId);
    if (profileError) return NextResponse.json({ error: profileError.message }, { status: 400 });
    return NextResponse.json({ message: active ? "User activated." : "User deactivated." });
  }

  if (action === "assign-role") {
    const roleCode = requiredText(payload.role, "role").toUpperCase();
    const { data: role, error: roleError } = await admin
      .from("roles")
      .select("id")
      .eq("code", roleCode)
      .single();
    if (roleError || !role) {
      return NextResponse.json({ error: roleError?.message ?? "User role was not found." }, { status: 400 });
    }
    const { error } = await admin.from("user_roles").upsert({
      user_id: userId,
      role_id: role.id,
    });
    if (error) return NextResponse.json({ error: error.message }, { status: 400 });
    return NextResponse.json({ message: `Role ${roleCode} assigned.` });
  }

  return NextResponse.json({ error: "Unsupported user operation." }, { status: 400 });
}

function asPayload(value: unknown): Payload {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Invalid request payload.");
  }
  return value as Payload;
}

function requiredText(value: unknown, label: string): string {
  const text = optionalText(value);
  if (!text) throw new Error(`${label} is required.`);
  return text;
}

function optionalText(value: unknown): string {
  return value === undefined || value === null ? "" : String(value).trim();
}
