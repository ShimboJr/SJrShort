import type { Metadata } from "next";
import { AdminConsole } from "@/components/admin/admin-console";
import { DashboardQueryProvider } from "@/components/dashboard/query-provider";
import { requireAdminPage } from "@/lib/auth/guards";

export const metadata: Metadata = {
  title: "Admin Console — SJr Short",
  robots: { index: false, follow: false },
};

export default async function AdminPage() {
  const admin = await requireAdminPage();

  return (
    <DashboardQueryProvider>
      <AdminConsole admin={admin} />
    </DashboardQueryProvider>
  );
}
