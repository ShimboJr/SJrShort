export function getSiteBaseUrl(): string {
  const raw =
    process.env.BASE_URL ??
    process.env.NEXT_PUBLIC_BASE_URL ??
    "http://localhost:3000";
  return raw.replace(/\/+$/, "");
}

export function getMetadataBase(): URL {
  try {
    return new URL(getSiteBaseUrl());
  } catch {
    return new URL("http://localhost:3000");
  }
}

