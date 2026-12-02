import type { Metadata } from "next";
import { DevelopersView } from "@/components/dashboard/developers-view";

export const metadata: Metadata = {
  title: "Developers — Dashboard",
  robots: { index: false, follow: false },
};

export default function DevelopersPage() {
  return <DevelopersView />;
}
