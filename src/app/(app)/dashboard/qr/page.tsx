import type { Metadata } from "next";
import { QrGalleryView } from "@/components/dashboard/qr-gallery-view";

export const metadata: Metadata = {
  title: "QR Codes — Dashboard",
  robots: { index: false, follow: false },
};

export default function QrCodesPage() {
  return <QrGalleryView />;
}

