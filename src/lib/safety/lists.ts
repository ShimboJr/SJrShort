import { BLOCKED_TARGET_HOSTS_LIST } from "@/lib/config";

/**
 * Configurable brand impersonation list with each brand's legitimate root
 * domains (so official links are never falsely flagged by heuristics).
 * Review and update periodically as phishing campaigns evolve.
 */
export interface ProtectedBrand {
  readonly name: string;
  readonly tokens: readonly string[];
  readonly officialDomains: readonly string[];
}

export const PROTECTED_BRANDS: readonly ProtectedBrand[] = [
  {
    name: "paypal",
    tokens: ["paypal"],
    officialDomains: ["paypal.com", "paypal.me"],
  },
  {
    name: "google",
    tokens: ["google", "gmail", "googledocs", "googledrive"],
    officialDomains: [
      "google.com",
      "google.co.uk",
      "google.com.ng",
      "gmail.com",
      "googleapis.com",
      "googleusercontent.com",
      "withgoogle.com",
    ],
  },
  {
    name: "apple",
    tokens: ["apple", "icloud"],
    officialDomains: ["apple.com", "icloud.com"],
  },
  {
    name: "microsoft",
    tokens: ["microsoft", "office365", "onedrive", "outlook", "azure"],
    officialDomains: [
      "microsoft.com",
      "office.com",
      "live.com",
      "outlook.com",
      "microsoftonline.com",
      "azure.com",
    ],
  },
  {
    name: "facebook",
    tokens: ["facebook", "fbcdn", "messenger"],
    officialDomains: ["facebook.com", "fb.com", "messenger.com", "meta.com"],
  },
  {
    name: "instagram",
    tokens: ["instagram"],
    officialDomains: ["instagram.com"],
  },
  {
    name: "whatsapp",
    tokens: ["whatsapp"],
    officialDomains: ["whatsapp.com", "wa.me"],
  },
  {
    name: "binance",
    tokens: ["binance"],
    officialDomains: ["binance.com", "binance.us"],
  },
  // Major Nigerian banks & fintechs
  {
    name: "gtbank",
    tokens: ["gtbank", "gtco", "guarantytrust"],
    officialDomains: ["gtbank.com", "gtcoplc.com"],
  },
  {
    name: "accessbank",
    tokens: ["accessbank", "accessmore"],
    officialDomains: ["accessbankplc.com", "theaccessbankukltd.co.uk"],
  },
  {
    name: "zenithbank",
    tokens: ["zenithbank"],
    officialDomains: ["zenithbank.com"],
  },
  {
    name: "uba",
    tokens: ["ubagroup", "ubabank", "ubaafrica"],
    officialDomains: ["ubagroup.com"],
  },
  {
    name: "firstbank",
    tokens: ["firstbanknigeria", "firstbank"],
    officialDomains: ["firstbanknigeria.com"],
  },
  {
    name: "kuda",
    tokens: ["kudabank"],
    officialDomains: ["kuda.com"],
  },
  {
    name: "opay",
    tokens: ["opayweb", "opayng", "opaybank"],
    officialDomains: ["opayweb.com"],
  },
  {
    name: "moniepoint",
    tokens: ["moniepoint"],
    officialDomains: ["moniepoint.com"],
  },
  {
    name: "paystack",
    tokens: ["paystack"],
    officialDomains: ["paystack.com", "paystack.co"],
  },
  {
    name: "flutterwave",
    tokens: ["flutterwave"],
    officialDomains: ["flutterwave.com"],
  },
  {
    name: "stanbicibtc",
    tokens: ["stanbicibtc"],
    officialDomains: ["stanbicibtc.com", "stanbicibtcbank.com"],
  },
  {
    name: "fidelitybank",
    tokens: ["fidelitybank"],
    officialDomains: ["fidelitybank.ng"],
  },
  {
    name: "fcmb",
    tokens: ["fcmb"],
    officialDomains: ["fcmb.com"],
  },
  {
    name: "wemabank",
    tokens: ["wemabank", "alatbywema"],
    officialDomains: ["wemabank.com", "alat.ng"],
  },
] as const;

/**
 * TLDs disproportionately abused in credential-harvesting and malware campaigns.
 * Triggers a heuristic flag (warning interstitial), not an outright block.
 */
export const SUSPICIOUS_TLDS: ReadonlySet<string> = new Set([
  "zip",
  "mov",
  "tk",
  "ml",
  "ga",
  "cf",
  "gq",
  "top",
  "xyz",
  "click",
  "work",
  "loan",
  "buzz",
  "rest",
  "icu",
  "cam",
  "cfd",
  "sbs",
  "monster",
  "quest",
]);

/**
 * Direct executable / installer file extensions that warrant a warning flag.
 */
export const EXECUTABLE_EXTENSIONS: readonly string[] = [
  ".exe",
  ".apk",
  ".scr",
  ".msi",
  ".bat",
  ".cmd",
  ".vbs",
  ".ps1",
  ".dmg",
  ".pkg",
  ".jar",
];

/**
 * Hosts indicating chained URL shorteners (used in both host & query inspection).
 */
export const CHAINED_SHORTENER_HOSTS: ReadonlySet<string> = new Set([
  ...BLOCKED_TARGET_HOSTS_LIST,
  "t.ly",
  "rb.gy",
  "tiny.cc",
  "v.gd",
  "short.io",
  "bl.ink",
  "lnkd.in",
  "adf.ly",
]);

/**
 * Query parameter keys commonly abused for open-redirect / encoded URL chaining.
 */
export const REDIRECT_PARAM_KEYS: ReadonlySet<string> = new Set([
  "url",
  "u",
  "redirect",
  "redirect_uri",
  "redirect_url",
  "next",
  "target",
  "dest",
  "destination",
  "goto",
  "continue",
  "return",
  "return_url",
  "r",
  "link",
  "out",
]);

/**
 * Google Web Risk / Safe Browsing documented test URLs.
 * Always treated as malicious by WebRiskProvider for deterministic verification.
 */
export const DOCUMENTED_TEST_MALWARE_PATHS: ReadonlyArray<{
  host: string;
  pathPrefix: string;
  threat: string;
}> = [
  {
    host: "testsafebrowsing.appspot.com",
    pathPrefix: "/s/malware.html",
    threat: "MALWARE",
  },
  {
    host: "testsafebrowsing.appspot.com",
    pathPrefix: "/s/phishing.html",
    threat: "SOCIAL_ENGINEERING",
  },
  {
    host: "testsafebrowsing.appspot.com",
    pathPrefix: "/s/unwanted.html",
    threat: "UNWANTED_SOFTWARE",
  },
  {
    host: "malware.testing.google.test",
    pathPrefix: "/testing/malware",
    threat: "MALWARE",
  },
];

export const MAX_SAFE_SUBDOMAIN_LABELS = 4; // e.g., a.b.c.d.example.com (5 labels) -> flagged
export const LONG_ENCODED_PARAM_LENGTH = 120;

