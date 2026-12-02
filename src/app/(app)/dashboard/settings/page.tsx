import type { Metadata } from "next";
import { SettingsView } from "@/components/dashboard/settings-view";

export const metadata: Metadata = {
  title: "Settings — Dashboard",
  robots: { index: false, follow: false },
};

export default function SettingsPage() {
  return <SettingsView />;
}

