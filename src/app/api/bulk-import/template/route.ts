import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/current-user";
import {
  createImportTemplate,
  type ImportSection,
} from "@/lib/bulk-import";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  const section = new URL(request.url).searchParams.get("section");
  if (section !== "inventory" && section !== "job-orders") {
    return NextResponse.json({ error: "Unknown import section." }, { status: 404 });
  }
  if (
    section === "inventory" &&
    !user.roles.some((role) => ["ADMIN", "WAREHOUSE"].includes(role))
  ) {
    return NextResponse.json({ error: "Warehouse or administrator role required." }, { status: 403 });
  }
  if (section === "job-orders" && !user.roles.includes("ADMIN")) {
    return NextResponse.json({ error: "Administrator role required." }, { status: 403 });
  }
  const buffer = await createImportTemplate(section as ImportSection);
  return new NextResponse(new Uint8Array(buffer), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${section}-bulk-import-template.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
