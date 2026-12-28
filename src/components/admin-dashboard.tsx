import type { AppSnapshot, CompanyHoliday } from "@/src/lib/app-data";
import type { AdminTab } from "@/src/lib/admin-workspace";
import { losAngelesDateTime } from "@/src/lib/app-time";
import { AdminWorkspace } from "./admin-workspace";
import { PageHeader } from "./page-header";

export function AdminDashboard({ snapshot, holidays, viewerId, initialTab = "requests" }: {
  snapshot: AppSnapshot;
  holidays: CompanyHoliday[];
  viewerId?: string;
  initialTab?: AdminTab;
}) {
  return (
    <section id="admin" className="page-section">
      <PageHeader eyebrow="Admin dashboard" title="Administrative overview" />
      <AdminWorkspace snapshot={snapshot} holidays={holidays} viewerId={viewerId} now={losAngelesDateTime()} initialTab={initialTab} />
    </section>
  );
}
