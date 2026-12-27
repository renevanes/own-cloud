/** De pagina waar de klant na het betalen bij Mollie op terugkomt. Die zegt wat er met de betaling is gebeurd, zonder iets van de klant te tonen. */
import type { FastifyInstance } from "fastify";
import { vertaalPagina } from "../taal/berichten.js";
import { taalVan } from "../taal/index.js";
import { isApart } from "./apart/soort.js";
import type { RateLimit } from "./codes.js";
import type { Ctx } from "./context.js";
import { getOrder } from "./db.js";
import { MISLUKT } from "./incasso.js";
import { handleWebhook } from "./payments.js";

const TERUG = "Ga terug naar de app of je beheerconsole.";
const KLAAR: Record<string, [string, string]> = {
  first: ["Betaling ontvangen", `Dank je wel! ${TERUG} Je cloud wordt nu klaargezet; dat duurt meestal een paar minuten.`],
  apart: ["Betaling ontvangen", `Dank je wel! ${TERUG} Je kunt nu om hulp vragen.`],
  mandate: ["Je betaalmethode is gewijzigd", `De volgende betaling gaat via je nieuwe betaalmethode. De cent van deze controle krijg je terug. ${TERUG}`],
  settle: ["Betaling ontvangen", `Dank je wel! Het openstaande bedrag is betaald. ${TERUG}`],
  klus: ["Betaling ontvangen", `Dank je wel! De klus is betaald. ${TERUG}`],
};
const NIET: [string, string] = ["De betaling is niet afgerond", "Er is niets afgeschreven. Ga terug naar de app of je beheerconsole en probeer het daar opnieuw."];
const WACHT: [string, string] = ["We wachten op je bank", "Dat duurt meestal maar even. Deze pagina kijkt vanzelf nog eens. Je mag hem ook sluiten."];
const ONBEKEND: [string, string] = ["Terug naar je cloud", `${TERUG} Daar zie je hoe het met je betaling staat.`];

const pagina = ([kop, tekst]: [string, string], opnieuw = false) => `<!doctype html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">${opnieuw ? `<meta http-equiv="refresh" content="4">` : ""}
<title>${kop}</title><style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;line-height:1.5;color:#1c2430;background:#f7f8fa}
h1{font-size:1.6rem}p{font-size:1.1rem}@media (prefers-color-scheme:dark){body{background:#12161c;color:#e7ebf0}}</style></head>
<body><h1>${kop}</h1><p>${tekst}</p></body></html>`;

export function betaaldRoute(app: FastifyInstance, ctx: Ctx, limiet: RateLimit) {
  const stand = (id: string) => (ctx.db.prepare("SELECT status FROM payments WHERE id = ?").get(id) as { status: string } | undefined)?.status;
  app.get<{ Querystring: { order?: string; soort?: string } }>("/betaald", async (req, reply) => {
    const o = /^[0-9a-f]{16}$/.test(req.query.order ?? "") ? getOrder(ctx.db, req.query.order!) : undefined, soort = String(req.query.soort ?? "first");
    const id = !o ? null : soort === "first" ? o.mollie_payment_id
      : (ctx.db.prepare("SELECT id FROM payments WHERE order_id = ? AND kind = ? ORDER BY created_at DESC, rowid DESC").get(o.id, soort) as { id: string } | undefined)?.id ?? null;
    let s = id ? stand(id) : undefined;
    // De klant is er vaak eerder dan het bericht van Mollie: dan meteen zelf kijken, maar niet lang wachten.
    if (id && s !== "paid" && !MISLUKT.includes(s ?? "") && limiet.ok(req.ip)) {
      const werk = handleWebhook(ctx, id).catch(() => {});
      ctx.track(werk);
      await Promise.race([werk, new Promise((r) => setTimeout(r, 4000))]);
      s = stand(id);
    }
    const tekst = !id ? ONBEKEND : s === "paid" ? KLAAR[soort === "first" && isApart(o!) ? "apart" : soort] ?? ONBEKEND : MISLUKT.includes(s ?? "") ? NIET : WACHT;
    return reply.type("text/html; charset=utf-8").header("cache-control", "no-store").send(vertaalPagina(taalVan(req), pagina(tekst, tekst === WACHT)));
  });
}
