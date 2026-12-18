/** Email (nodemailer; Spanish and English templates, i18n.ts). Without SMTP, email is disabled (AR §3.4). */
import nodemailer from "nodemailer";
import type { Config } from "./config";
import type { Logger } from "./util";

export interface Mailer {
  enabled: boolean;
  send(to: string, subject: string, text: string): Promise<void>;
  /** Latest emails (only for tests with the in-memory mailer). */
  sent?: { to: string; subject: string; text: string }[];
}

export function createMailer(config: Config, log: Logger): Mailer {
  if (!config.smtp) return { enabled: false, async send() {} };
  const smtp = config.smtp;
  const transport = nodemailer.createTransport({
    host: smtp.host,
    port: smtp.port,
    secure: smtp.secure,
    auth: smtp.user ? { user: smtp.user, pass: smtp.pass ?? "" } : undefined,
  });
  return {
    enabled: true,
    async send(to, subject, text) {
      try {
        await transport.sendMail({ from: smtp.from, to, subject, text });
      } catch (e) {
        log.warn("Could not send email", (e as Error).message);
      }
    },
  };
}

export function memoryMailer(): Mailer {
  const sent: { to: string; subject: string; text: string }[] = [];
  return { enabled: true, sent, async send(to, subject, text) { sent.push({ to, subject, text }); } };
}

/** es/en templates (i18n.ts) */
export { mailTemplates as templates } from "./i18n";
