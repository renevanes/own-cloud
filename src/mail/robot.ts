/** Mail waar geen mens achter zit. */
import type { ParsedMail } from "mailparser";

/** Afzenders waar nooit een mens achter zit. */
export const ROBOT = /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon|postmaster|bounces?|notifications?|newsletters?|nieuwsbrief|news|root|daemon|list|owner|request)([-_+.=].*)?$|[-_.](noreply|no-reply|bounces?|owner|request)$/i;

/** Zegt het bericht zelf dat er geen mens achter zit: een automatisch antwoord, een lijst, een nieuwsbrief of een foutmelding? */
export function automatisch(m: ParsedMail): boolean {
  const header = (name: string) => m.headerLines.filter((h) => h.key === name).map((h) => h.line.slice(h.line.indexOf(":") + 1).trim().toLowerCase());
  return header("auto-submitted").some((v) => !v.startsWith("no")) || header("precedence").some((v) => /bulk|junk|list|auto/.test(v)) || header("x-auto-response-suppress").some((v) => /all|oof|autoreply/.test(v))
    || header("return-path").some((v) => v === "<>") || m.headerLines.some((h) => /^(list-|x-autoreply|x-autorespond|x-loop|feedback-id)/.test(h.key));
}
