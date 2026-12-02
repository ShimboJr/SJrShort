import type { Metadata } from "next";
import { LinksView } from "@/components/dashboard/links-view";

export const metadata: Metadata = {
  title: "Links — Dashboard",
  robots: { index: false, follow: false },
};

export default function DashboardPage() {
  return <LinksView />;
}
