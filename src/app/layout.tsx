import type { Metadata } from "next";
import { AppShell } from "@/components/app-shell";
import { getCurrentUser } from "@/lib/current-user";
import { isLocalDatabaseConfigured } from "@/lib/db";
import { getQcPendingCount } from "@/lib/qc-summary";
import "./globals.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Forage | Production Operations",
  description:
    "Warehouse inventory, production packing, quality control and traceability.",
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const user = await getCurrentUser();
  const qcPendingCount = user ? await getQcPendingCount() : 0;
  return (
    <html lang="en">
      <body>
        <AppShell
          user={user}
          localAuth={isLocalDatabaseConfigured()}
          qcPendingCount={qcPendingCount}
        >
          {children}
        </AppShell>
      </body>
    </html>
  );
}
