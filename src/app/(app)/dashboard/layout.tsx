import { requireUserPage } from "@/lib/auth/guards";
import { serverEnv } from "@/lib/env";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { DashboardQueryProvider } from "@/components/dashboard/query-provider";

export default async function DashboardLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const user = await requireUserPage("/dashboard");

  return (
    <DashboardQueryProvider>
      <DashboardShell user={user} baseUrl={serverEnv.BASE_URL}>
        {children}
      </DashboardShell>
    </DashboardQueryProvider>
  );
}

