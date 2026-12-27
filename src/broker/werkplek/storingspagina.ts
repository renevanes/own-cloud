/**
 * De openbare storingspagina (/storingen): wat er nu speelt en wat er was, ook te lezen als iemands cloud niet werkt. Alleen
 * berichten over een storing of onderhoud die een medewerker zelf voor iedereen plaatst en openbaar laat. Een bericht aan één klant
 * of een groep, een automatisch bericht of een datalek komt er nooit op. Staat uit tot je hem aanzet.
 */
import type { FastifyInstance, FastifyReply } from "fastify";
import type { Ctx } from "../context.js";
import { getSetting } from "../db.js";
import { getBrand } from "../brand.js";
import { vertaalOm } from "../../taal/berichten.js";
import { streek, taalVan } from "../../taal/index.js";
import { type AnnouncementRow, announcementActive } from "../mededeling.js";

const TERUG = 90 * 86400_000;
export const storingspaginaAan = (ctx: Ctx) => getSetting<{ aan: boolean }>(ctx.db, "storingspagina")?.aan === true;

/** Na het plaatsen: hoort dit bericht op de storingspagina? */
export function maakOpenbaar(ctx: Ctx, a: AnnouncementRow, wil: unknown) {
  if (wil !== true || a.order_ids || a.auto || !["storing", "onderhoud"].includes(a.severity)) return false;
  ctx.db.prepare("INSERT OR IGNORE INTO openbare_berichten (announcement_id) VALUES (?)").run(a.id);
  return true;
}

export function openbareStoringen(ctx: Ctx, now = Date.now()) {
  const rows = (ctx.db.prepare("SELECT * FROM announcements WHERE id IN (SELECT announcement_id FROM openbare_berichten) AND created_at > ? ORDER BY created_at DESC, rowid DESC").all(now - TERUG) as AnnouncementRow[]);
  const gepland = rows.filter((a) => !a.ended_at && a.starts_at && a.starts_at > now);
  const nu = rows.filter((a) => announcementActive(a, now));
  return { nu, gepland, eerder: rows.filter((a) => !nu.includes(a) && !gepland.includes(a)) };
}

const e = (v: string) => v.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);
/** Een eenvoudige openbare pagina in de kleur van de aanbieder. */
export function pagina(ctx: Ctx, reply: FastifyReply, titel: string, inhoud: string) {
  const b = getBrand(ctx), accent = b.accentColor && /^#[0-9a-f]{6}$/i.test(b.accentColor) ? b.accentColor : "#0c6b4e";
  reply.header("content-type", "text/html; charset=utf-8").header("cache-control", "no-store").header("referrer-policy", "no-referrer").header("x-content-type-options", "nosniff")
    .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'");
  return `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${titel}</title>
<style>:root{color-scheme:light dark}body{font:17px/1.55 system-ui,sans-serif;margin:0;background:#f3f5f2;color:#1d2b24}main{max-width:620px;margin:6vh auto;padding:0 20px 40px}h1{font-size:28px;line-height:1.2}h2{font-size:19px;margin-top:32px}.stand{border-left:6px solid ${accent};background:#fff;padding:12px 16px;border-radius:10px;font-weight:600}.stand.mis{border-color:#b3261e}article{background:#fff;border-radius:10px;padding:12px 16px;margin:10px 0}article p{white-space:pre-wrap;margin:6px 0 0}small{color:#5d6b63}.btn{font:inherit;font-weight:600;padding:12px 22px;border-radius:12px;border:1px solid #c9d2cc;background:#fff;color:inherit;cursor:pointer;margin:0 8px 8px 0}
@media (prefers-color-scheme:dark){body{background:#12161c;color:#e7ebf0}.stand,article,.btn{background:#1c222a}small{color:#9aa5b1}.btn{border-color:#39424d}}</style></head><body><main>${inhoud}</main></body></html>`;
}

export function registerStoringspagina(app: FastifyInstance, ctx: Ctx, httpError: (reply: FastifyReply, status: number, error: string) => unknown) {
  app.get("/storingen", async (req, reply) => {
    if (!storingspaginaAan(ctx)) return httpError(reply, 404, "Niet gevonden");
    const taal = taalVan(req), s = openbareStoringen(ctx), merk = getBrand(ctx).name;
    const dt = (ms: number) => new Date(ms).toLocaleString(streek(taal), { timeZone: "Europe/Amsterdam", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
    return vertaalOm(taal, (vast) => {
      const stuk = (a: AnnouncementRow) => `<article><b>${vast(e(a.title))}</b><br><small>${a.severity === "storing" ? "Storing" : "Onderhoud"} · ${vast(dt(a.starts_at ?? a.created_at))}${a.ended_at ?? a.ends_at ? ` – ${vast(dt((a.ended_at ?? a.ends_at)!))}` : ""}</small><p>${vast(e(a.body))}</p></article>`;
      const mis = s.nu.some((a) => a.severity === "storing");
      return pagina(ctx, reply, `Storingen bij ${vast(e(merk))}`, `<h1>Storingen bij ${vast(e(merk))}</h1>
<p class="stand${mis ? " mis" : ""}">${mis ? "Er is nu een storing" : s.nu.length ? "Er is nu onderhoud" : "Er zijn geen storingen bekend"}</p>
${s.nu.map(stuk).join("")}${s.gepland.length ? `<h2>Gepland onderhoud</h2>${s.gepland.map(stuk).join("")}` : ""}
${s.eerder.length ? `<h2>De laatste drie maanden</h2>${s.eerder.map(stuk).join("")}` : ""}`);
    }, { html: true });
  });
}
