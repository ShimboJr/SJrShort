import type { Metadata } from "next";
import { ImportLinksView } from "@/components/dashboard/import-view";

export const metadata: Metadata = {
  title: "Import & Export — Dashboard",
  robots: { index: false, follow: false },
};

export default function ImportPage() {
  return <ImportLinksView />;
}

