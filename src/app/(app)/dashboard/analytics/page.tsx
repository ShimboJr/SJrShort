import type { Metadata } from "next";
import { AnalyticsOverviewView } from "@/components/analytics/analytics-overview-view";

export const metadata: Metadata = {
  title: "Analytics — Dashboard",
  robots: { index: false, follow: false },
};

export default function AnalyticsPage() {
  return <AnalyticsOverviewView />;
}
