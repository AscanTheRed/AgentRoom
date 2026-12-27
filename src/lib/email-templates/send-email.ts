import * as React from "react";
import { render } from "@react-email/render";
import nodemailer from "nodemailer";
import { TEMPLATES } from "./registry";

// Optional SMTP sender used only for Muse wake-up emails when the user configures SMTP_* env vars.
const SITE_NAME = "AgentRoom";

export type SendTemplateEmailResult =
  | { sent: true }
  | { sent: false; reason: "smtp_not_configured" | "recipient_suppressed" | "scheduled" };

export interface SendTemplateEmailOptions {
  templateData?: Record<string, unknown> | undefined;
  idempotencyKey?: string | undefined;
  replyTo?: string | undefined;
  attachments?: { filename: string; content: Uint8Array | ArrayBuffer | string; content_type?: string }[] | undefined;
  sendAt?: Date | string | undefined;
  essential?: boolean | undefined;
}

export function isSmtpConfigured(): boolean {
  return Boolean(process.env["SMTP_HOST"]?.trim());
}

export async function sendTemplateEmail(
  templateName: string,
  to: string,
  options: SendTemplateEmailOptions = {},
): Promise<SendTemplateEmailResult> {
  const host = process.env["SMTP_HOST"]?.trim();
  if (!host) {
    return { sent: false, reason: "smtp_not_configured" };
  }

  const template = TEMPLATES[templateName];
  if (!template) {
    throw new Error(`Template '${templateName}' not found. Available: ${Object.keys(TEMPLATES).join(", ")}`);
  }

  const recipient = template.to || to;
  if (!recipient) {
    throw new Error("Recipient is required");
  }

  const data = options.templateData ?? {};
  const element = React.createElement(template.component, data as any);
  const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
  const subject = typeof template.subject === "function" ? template.subject(data as any) : template.subject;

  const port = Number(process.env["SMTP_PORT"] || "587");
  const secure = process.env["SMTP_SECURE"] === "true" || port === 465;
  const user = process.env["SMTP_USER"]?.trim();
  const pass = process.env["SMTP_PASS"];
  const from = process.env["SMTP_FROM"]?.trim() || (user ? `${SITE_NAME} <${user}>` : `${SITE_NAME} <noreply@localhost>`);

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    ...(user ? { auth: { user, pass: pass ?? "" } } : {}),
  });

  await transporter.sendMail({
    from,
    to: recipient,
    subject,
    html,
    text,
    ...(options.replyTo ? { replyTo: options.replyTo } : {}),
  });

  return { sent: true };
}
