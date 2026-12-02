import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { LinkDetailView } from "@/components/analytics/link-detail-view";

export const metadata: Metadata = {
  title: "Link Analytics — Dashboard",
  robots: { index: false, follow: false },
};

interface PageProps {
  params: Promise<{ id: string }>;
}

export default async function DashboardLinkDetailPage({ params }: PageProps) {
  const { id } = await params;
  if (!/^\d+$/.test(id)) {
    notFound();
  }
  const linkId = Number(id);
  if (!Number.isSafeInteger(linkId) || linkId <= 0) {
    notFound();
  }

  return <LinkDetailView linkId={linkId} />;
}

