export const SUPPORTED_LOCALES = [
  { code: "en", label: "English", nativeLabel: "English" },
] as const;

export type LocaleCode = (typeof SUPPORTED_LOCALES)[number]["code"];

export const DEFAULT_LOCALE: LocaleCode = "en";

export interface SiteMessages {
  nav: {
    features: string;
    api: string;
    reportAbuse: string;
    signIn: string;
    dashboard: string;
    signOut: string;
    openMenu: string;
  };
  footer: {
    product: string;
    developers: string;
    legal: string;
    company: string;
    status: string;
    languageLabel: string;
    copyright: string;
  };
}

const enMessages: SiteMessages = {
  nav: {
    features: "Features",
    api: "API",
    reportAbuse: "Report abuse",
    signIn: "Sign in with Google",
    dashboard: "Dashboard",
    signOut: "Sign out",
    openMenu: "Open navigation menu",
  },
  footer: {
    product: "Product",
    developers: "Developers",
    legal: "Legal",
    company: "Company",
    status: "System status",
    languageLabel: "Language",
    copyright: "SJr Short. All rights reserved.",
  },
};

const DICTIONARIES: Record<LocaleCode, SiteMessages> = {
  en: enMessages,
};

export function getMessages(locale: LocaleCode = DEFAULT_LOCALE): SiteMessages {
  return DICTIONARIES[locale] ?? DICTIONARIES.en;
}

