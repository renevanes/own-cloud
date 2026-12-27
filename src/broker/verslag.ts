/** Wie iets deed: de medewerker en het verslag van wat er gebeurde. */
import type { Ctx } from "./context.js";

export interface StaffRow {
  id: string; email: string; name: string | null; role: Role;
  totp_enc: Buffer | null; totp_pending_enc: Buffer | null; totp_last_step: number;
  invited_by: string | null; created_at: number; last_login_at: number | null;
}
export const getStaff = (ctx: Ctx, id: string) => ctx.db.prepare("SELECT * FROM staff WHERE id = ?").get(id) as StaffRow | undefined;
export function audit(ctx: Ctx, who: StaffRow | null, action: string, target?: string | null, detail?: unknown) {
  ctx.db.prepare("INSERT INTO audit (at, staff_id, staff_email, action, target, detail) VALUES (?, ?, ?, ?, ?, ?)")
    .run(Date.now(), who?.id ?? null, who?.email ?? null, action, target ?? null, detail === undefined ? null : typeof detail === "string" ? detail : JSON.stringify(detail));
}

/** "wederverkoper" kies je niet bij Medewerkers: die hoort altijd bij een wederverkoper (wederverkoop/index.ts). */
export type Role = (typeof ROLES)[number] | "wederverkoper";

export const ROLES = ["eigenaar", "beheer", "support", "financien"] as const;
