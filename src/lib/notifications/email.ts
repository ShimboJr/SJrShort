import { serverEnv } from "@/lib/env";

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailSendResult {
  sent: boolean;
  provider: "brevo" | "console" | "disabled";
  id?: string;
}

export interface EmailProvider {
  send(message: EmailMessage): Promise<EmailSendResult>;
}

const BREVO_SMTP_ENDPOINT = "https://api.brevo.com/v3/smtp/email";

/**
 * Parses an RFC 5322-style sender string such as `"SJR Short <notifications@sjrshort.com>"`
 * or a plain email `"notifications@sjrshort.com"` into Brevo's `{ name?, email }` object.
 */
export function parseSenderAddress(raw: string): {
  name?: string;
  email: string;
} {
  const trimmed = raw.trim();
  const angleMatch = trimmed.match(/^(.+?)\s*<([^<>]+)>$/);
  if (angleMatch) {
    const name = angleMatch[1]?.trim().replace(/^["']|["']$/g, "");
    const email = angleMatch[2]?.trim() ?? "";
    return name ? { name, email } : { email };
  }
  return { email: trimmed };
}

export class BrevoEmailProvider implements EmailProvider {
  constructor(
    private readonly apiKey: string,
    private readonly fromAddress: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send(message: EmailMessage): Promise<EmailSendResult> {
    const sender = parseSenderAddress(this.fromAddress);

    const res = await this.fetchFn(BREVO_SMTP_ENDPOINT, {
      method: "POST",
      headers: {
        "api-key": this.apiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        sender,
        to: [{ email: message.to }],
        subject: message.subject,
        htmlContent: message.html,
        textContent: message.text,
      }),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => "");
      throw new Error(
        `Brevo email delivery failed (${res.status}): ${errBody.slice(0, 200)}`,
      );
    }

    const payload = (await res.json().catch(() => ({}))) as {
      messageId?: string;
    };
    return { sent: true, provider: "brevo", id: payload.messageId };
  }
}

class ConsoleEmailProvider implements EmailProvider {
  async send(message: EmailMessage): Promise<EmailSendResult> {
    console.info("[email:console-fallback]", {
      to: message.to,
      subject: message.subject,
      preview: message.text.slice(0, 140),
    });
    return { sent: true, provider: "console" };
  }
}

export function isNotificationsEnabled(): boolean {
  return Boolean(serverEnv.ENABLE_NOTIFICATIONS);
}

export function getEmailProvider(): EmailProvider {
  const apiKey = serverEnv.BREVO_API_KEY;
  if (apiKey) {
    const from =
      serverEnv.EMAIL_FROM ?? "SJR Short <notifications@sjrshort.com>";
    return new BrevoEmailProvider(apiKey, from);
  }
  return new ConsoleEmailProvider();
}

export async function sendMilestoneNotification(params: {
  to: string;
  userName?: string | null;
  code: string;
  title?: string | null;
  milestone: number;
  totalClicks: number;
  baseUrl?: string;
  provider?: EmailProvider;
}): Promise<EmailSendResult> {
  if (!params.provider && !isNotificationsEnabled()) {
    return { sent: false, provider: "disabled" };
  }

  const base = (params.baseUrl ?? serverEnv.BASE_URL).replace(/\/+$/, "");
  const shortUrl = `${base}/${params.code}`;
  const label = params.title?.trim() || params.code;
  const formattedMilestone = params.milestone.toLocaleString("en-US");

  const subject = `Your link "${label}" reached ${formattedMilestone} clicks`;
  const text = [
    `Hi ${params.userName || "there"},`,
    "",
    `Your short link ${shortUrl} (${label}) just crossed ${formattedMilestone} total clicks (currently ${params.totalClicks.toLocaleString("en-US")}).`,
    "",
    `View full analytics: ${base}/dashboard/analytics`,
    `Manage notification preferences: ${base}/dashboard/settings`,
  ].join("\n");

  const html = `
    <div style="font-family:Inter,system-ui,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0F172A;">
      <h2 style="margin:0 0 12px;font-size:20px;">Milestone reached: ${formattedMilestone} clicks</h2>
      <p style="margin:0 0 16px;color:#475569;line-height:1.5;">
        Your short link <strong>${escapeHtml(label)}</strong>
        (<a href="${escapeHtml(shortUrl)}" style="color:#4F46E5;">${escapeHtml(shortUrl)}</a>)
        has reached <strong>${params.totalClicks.toLocaleString("en-US")}</strong> clicks.
      </p>
      <a href="${escapeHtml(base)}/dashboard/analytics"
         style="display:inline-block;background:#4F46E5;color:#FFFFFF;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;font-size:14px;">
        Open Analytics
      </a>
      <p style="margin:24px 0 0;font-size:12px;color:#64748B;">
        Manage email alerts anytime in <a href="${escapeHtml(base)}/dashboard/settings" style="color:#4F46E5;">Settings</a>.
      </p>
    </div>
  `.trim();

  const provider = params.provider ?? getEmailProvider();
  return provider.send({ to: params.to, subject, html, text });
}

export async function sendWeeklyDigestEmail(params: {
  to: string;
  userName?: string | null;
  totalClicks7d: number;
  uniqueVisitors7d: number;
  topLinks: Array<{ code: string; title: string | null; clicks: number }>;
  baseUrl?: string;
  provider?: EmailProvider;
}): Promise<EmailSendResult> {
  if (!params.provider && !isNotificationsEnabled()) {
    return { sent: false, provider: "disabled" };
  }

  const base = (params.baseUrl ?? serverEnv.BASE_URL).replace(/\/+$/, "");
  const subject = `Your weekly SJR Short summary: ${params.totalClicks7d.toLocaleString("en-US")} clicks`;
  const lines = params.topLinks.map(
    (l, i) =>
      `${i + 1}. ${l.title?.trim() || l.code} (${base}/${l.code}) — ${l.clicks.toLocaleString("en-US")} clicks`,
  );

  const text = [
    `Hi ${params.userName || "there"},`,
    "",
    `Over the past 7 days your links received ${params.totalClicks7d.toLocaleString("en-US")} clicks from ~${params.uniqueVisitors7d.toLocaleString("en-US")} unique visitors.`,
    "",
    lines.length > 0 ? "Top links:\n" + lines.join("\n") : "No clicks recorded this week.",
    "",
    `Full analytics: ${base}/dashboard/analytics`,
  ].join("\n");

  const listHtml = params.topLinks
    .map(
      (l) =>
        `<li style="margin-bottom:6px;"><strong>${escapeHtml(l.title?.trim() || l.code)}</strong> — ${l.clicks.toLocaleString("en-US")} clicks</li>`,
    )
    .join("");

  const html = `
    <div style="font-family:Inter,system-ui,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0F172A;">
      <h2 style="margin:0 0 12px;font-size:20px;">Your 7-day click summary</h2>
      <p style="margin:0 0 16px;color:#475569;">
        <strong>${params.totalClicks7d.toLocaleString("en-US")}</strong> total clicks &middot;
        <strong>${params.uniqueVisitors7d.toLocaleString("en-US")}</strong> unique visitors
      </p>
      ${listHtml ? `<ol style="padding-left:20px;color:#0F172A;">${listHtml}</ol>` : "<p style='color:#64748B;'>No clicks recorded this week.</p>"}
      <a href="${escapeHtml(base)}/dashboard/analytics"
         style="display:inline-block;margin-top:16px;background:#4F46E5;color:#FFFFFF;text-decoration:none;padding:10px 18px;border-radius:8px;font-weight:600;font-size:14px;">
        View Analytics
      </a>
    </div>
  `.trim();

  const provider = params.provider ?? getEmailProvider();
  return provider.send({ to: params.to, subject, html, text });
}

export async function sendLinkBlockedNotification(params: {
  to: string;
  userName?: string | null;
  code: string;
  title?: string | null;
  reasons: string[];
  baseUrl?: string;
  provider?: EmailProvider;
}): Promise<EmailSendResult> {
  if (!params.provider && !isNotificationsEnabled()) {
    return { sent: false, provider: "disabled" };
  }

  const base = (params.baseUrl ?? serverEnv.BASE_URL).replace(/\/+$/, "");
  const label = params.title?.trim() || params.code;
  const reasonText =
    params.reasons.length > 0 ? params.reasons.join(", ") : "policy violation";
  const subject = `Safety notice: your short link "${label}" has been blocked`;
  const text = [
    `Hi ${params.userName || "there"},`,
    "",
    `Your short link ${base}/${params.code} (${label}) was blocked by SJR Short safety checks (${reasonText}).`,
    "",
    `If you believe this was a mistake, contact ${serverEnv.ABUSE_CONTACT_EMAIL ?? "abuse@sjrshort.com"}.`,
  ].join("\n");

  const html = `
    <div style="font-family:Inter,system-ui,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0F172A;">
      <h2 style="margin:0 0 12px;font-size:20px;color:#EF4444;">Short link blocked</h2>
      <p style="margin:0 0 12px;color:#475569;line-height:1.5;">
        Your short link <strong>${escapeHtml(label)}</strong> (<code>${escapeHtml(params.code)}</code>) was blocked after being identified as unsafe (${escapeHtml(reasonText)}).
      </p>
      <p style="margin:0;font-size:12px;color:#64748B;">
        To appeal this decision, contact ${escapeHtml(serverEnv.ABUSE_CONTACT_EMAIL ?? "abuse@sjrshort.com")}.
      </p>
    </div>
  `.trim();

  const provider = params.provider ?? getEmailProvider();
  return provider.send({ to: params.to, subject, html, text });
}

export async function sendReportAcknowledgementEmail(params: {
  to: string;
  code: string;
  reportId: number;
  provider?: EmailProvider;
}): Promise<EmailSendResult> {
  if (!params.provider && !isNotificationsEnabled()) {
    return { sent: false, provider: "disabled" };
  }

  const subject = `Abuse report received (#${params.reportId})`;
  const text = [
    "Thank you for helping keep SJR Short safe.",
    "",
    `We received your abuse report (#${params.reportId}) for short code "${params.code}".`,
    "Our safety systems and moderation team will review it promptly.",
  ].join("\n");

  const html = `
    <div style="font-family:Inter,system-ui,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#0F172A;">
      <h2 style="margin:0 0 12px;font-size:18px;">Abuse report received (#${params.reportId})</h2>
      <p style="margin:0;color:#475569;line-height:1.5;">
        Thank you for reporting <code>${escapeHtml(params.code)}</code>. Our safety systems and moderation team will review your report promptly.
      </p>
    </div>
  `.trim();

  const provider = params.provider ?? getEmailProvider();
  return provider.send({ to: params.to, subject, html, text });
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
