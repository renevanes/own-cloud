/**
 * Grenzen bij aanbieders: hoeveel vragen je mag stellen, en hoeveel projecten, domeinen of servers je mag hebben (BROKER.md, "Grenzen bij
 * aanbieders"). Loopt een betaalde bestelling daartegenaan, dan is ze niet mislukt: ze wacht en gaat vanzelf verder. Bij een volle grens moet
 * de aanbieder iets doen; die hoort het één keer per dag.
 */
import { ApiError } from "./aanroep.js";
import type { Ctx } from "./context.js";
import { getSetting, setSetting } from "./db.js";
import { trySend } from "./mail.js";
import { isOp } from "../cluster/voorraad.js";

const UUR = 3600_000;
/** `op`: geen grens van je account, maar de aanbieder heeft zelf even niets over. */
export interface Grens { bij: string; wat: string; wachtMs: number; vol: boolean; op?: boolean }

const RAAD: Record<string, string> = {
  Scaleway: "Vraag bij Scaleway een hogere grens aan (console.scaleway.com, onder je organisatie bij Quotas).",
  deSEC: "Mail support@desec.io vanaf het adres van je account en vraag om meer domeinen. In de app staat die mail klaar bij Je dienst.",
  Hetzner: "Vraag bij Hetzner een hogere grens aan (console.hetzner.com, bij Limits van je project).",
  UpCloud: "Vraag bij UpCloud een hogere grens aan (hub.upcloud.com, bij je account).",
  OVHcloud: "Kijk in het beheer bij Aanbod, onder Servers bij OVHcloud. Daar zet je kopen aan en kies je hoeveel servers er in dertig dagen bij mogen.",
};

/** Is deze fout een grens van een aanbieder? Dan hoelang wachten, en of iemand er iets aan moet doen. */
export function grensVan(e: unknown): Grens | null {
  if (!(e instanceof ApiError)) return null;
  if (e.status === 429) return { bij: e.service, wat: "te veel vragen op een dag", wachtMs: Math.min(Math.max(e.wachtMs ?? 0, 60_000), 6 * UUR), vol: false };
  const b = e.body as { type?: string; details?: { resource?: string; quota?: number }[]; error?: { code?: string; error_code?: string } } | undefined;
  const vol = (wat: string): Grens => ({ bij: e.service, wat, wachtMs: UUR, vol: true });
  // Scaleway: type quotas_exceeded, of een gewone 400 met deze zin (scaleway-sdk-go, scw/errors.go, nagekeken 28-12-2026).
  if (e.service === "Scaleway" && (b?.type === "quotas_exceeded" || /quota exceeded/i.test(e.message))) return vol(b?.details?.[0]?.resource ? [b.details[0].resource, b.details[0].quota].filter(Boolean).join(", ") : "het aantal onderdelen in je organisatie");
  if (e.service === "deSEC" && e.status === 403 && /domain limit/i.test(e.message)) return vol("het aantal domeinen in je account");
  if (e.service === "Hetzner" && b?.error?.code === "resource_limit_exceeded") return vol("het aantal servers in je project");
  if (e.service === "Hetzner" && isOp(b?.error?.code)) return { ...vol("geen servers over"), op: true };
  if (e.service === "OVHcloud" && isOp(b?.error?.code)) return { ...vol("geen servers over"), op: true };
  if (e.service === "OVHcloud" && b?.error?.code === "kopen_dicht") return vol(e.message);
  if (e.service === "UpCloud" && /LIMIT_REACHED/.test(b?.error?.error_code ?? "")) return vol("wat je account aan servers mag hebben");
  return null;
}

/** De beheerder hoort het één keer per dag per aanbieder, en niet bij een korte wachttijd: die gaat vanzelf voorbij. */
export async function meldGrens(ctx: Ctx, g: Grens) {
  if (!g.vol && g.wachtMs < UUR) return;
  const sleutel = `${g.bij}:${g.wat}`, gemeld = getSetting<Record<string, number>>(ctx.db, "grens_gemeld") ?? {}, nu = Date.now();
  if (nu - (gemeld[sleutel] ?? 0) < 24 * UUR) return;
  setSetting(ctx.db, "grens_gemeld", { ...Object.fromEntries(Object.entries(gemeld).filter(([, t]) => nu - t < 24 * UUR)), [sleutel]: nu });
  if (g.op) return trySend(ctx.mail, ctx.cfg.adminEmail, `Even geen servers over bij ${g.bij}`, `${g.bij} heeft nu geen server over van het formaat en op de plek die een klant nodig heeft.\n\nJe hoeft niets te doen: de cloud van je klant probeert het vanzelf opnieuw, zo nodig op een andere plek uit zijn pakket. Duurt het langer dan een dag, kies dan in het beheer bij Aanbod een andere plek of een ander formaat.`);
  const n = (ctx.db.prepare("SELECT COUNT(*) AS n FROM orders WHERE status IN ('paid','provisioning')").get() as { n: number }).n;
  const wachten = n ? `Betaalde bestellingen die hierop wachten: ${n}. Ze gaan vanzelf verder zodra het kan.` : "Er wacht nu geen betaalde bestelling op.";
  const raad = g.vol ? RAAD[g.bij] ?? "Vraag de aanbieder om een hogere grens." : `Over ongeveer ${Math.ceil(g.wachtMs / UUR)} uur mag het weer. Je hoeft niets te doen, maar gebeurt dit vaker, vraag dan om een hogere grens.`;
  await trySend(ctx.mail, ctx.cfg.adminEmail, `Grens bereikt bij ${g.bij}`, `Je Dienst zit bij ${g.bij} aan een grens: ${g.wat}.\n\n${wachten}\n\n${raad}`);
}
