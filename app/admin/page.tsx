import { LoginScreen } from "@/src/components/login-screen";
import { PendingScreen } from "@/src/components/pending-screen";
import { Shell } from "@/src/components/shell";
import { AdminDashboard } from "@/src/components/admin-dashboard";
import { getCompanyHolidays } from "@/src/lib/app-data";
import { parseAdminTab } from "@/src/lib/admin-workspace";
import { requireAdminPage } from "@/src/lib/session";

export default async function AdminPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const [{ profile, setupError, snapshot }, { tab }] = await Promise.all([requireAdminPage(), searchParams]);

  if (!profile) return <LoginScreen setupError={setupError} />;
  if (profile.status !== "Active" || !snapshot) return <PendingScreen profile={profile} />;

  const holidays = await getCompanyHolidays();

  return (
    <Shell profile={profile}>
      <AdminDashboard snapshot={snapshot} holidays={holidays} viewerId={profile.id} initialTab={parseAdminTab(tab)} />
    </Shell>
  );
}
