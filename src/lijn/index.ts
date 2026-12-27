/**
 * De open lijn: zolang iemand de app voor zich heeft, houdt die één verbinding open waarover de cloud meteen iets kan vertellen. Een scherm
 * ververst zo direct in plaats van eens per tien seconden, en mensen zien elkaar typen (src/samen).
 *
 *   stuurAan(wie, { chat: … })      naar alles waar deze persoon de app open heeft
 *   lijn(id, wie)?.stuur({ … })     naar één open app
 *   bijSluiten((l) => …)            iemand ging weg, of de verbinding viel weg
 *
 * Omlaag gaat het als een antwoord dat nooit klaar is (text/event-stream); omhoog met gewone verzoeken. Zo werkt het door elke webserver heen, en
 * stuurt een server die niet de leider is het vanzelf door. Er wordt niets bewaard: wat iemand mist terwijl de lijn dicht is, haalt de app zelf op.
 */
import crypto from "node:crypto";
import { Readable } from "node:stream";
import type { FastifyInstance } from "fastify";
import { afStoppen, bijStoppen } from "../afronden.js";
import { persoon, requireAuth, tokenFrom, tokenUser } from "../auth.js";
import { runtime } from "../cluster/runtime.js";
import { bijStand, standVan } from "../stand.js";

export interface Lijn { readonly id: string; readonly wie: number; stuur(o: object): void; sluit(): void }
interface Open extends Lijn { leeft(): boolean; teken(): void; stand: string; gat: number; laatst: number }

/** Een teken van leven, ruim binnen de grens van elke webserver ertussen. Dan ook kijken of diegene nog mag. */
const LEEFT = 20_000;
/** Zoveel mag er blijven liggen bij een trage verbinding. Meer, dan begint de app liever opnieuw. */
const VOL = 2_000_000;
const PER_PERSOON = 20, SAMEN = 5_000;

const open = new Map<string, Open>(), weg = new Set<(l: Lijn) => void>();

export const lijn = (id: string | undefined, wie: number): Lijn | undefined => { const l = id ? open.get(id) : undefined; return l?.wie === wie ? l : undefined; };
export const lijnenVan = (wie: number): Lijn[] => [...open.values()].filter((l) => l.wie === wie);
export const aantalLijnen = () => open.size;
export function stuurAan(wie: number, o: object) { for (const l of open.values()) if (l.wie === wie) l.stuur(o); }
/** Voor onderdelen die bijhouden wie er meekijkt. */
export const bijSluiten = (f: (l: Lijn) => void) => void weg.add(f);
export function sluitLijnen() { for (const l of [...open.values()]) l.sluit(); }
bijStoppen(sluitLijnen);

function maak(wie: number, token: string | undefined): { lijn: Open; uit: Readable } {
  const eigen = [...open.values()].filter((l) => l.wie === wie);
  for (const l of eigen.slice(0, Math.max(0, eigen.length - PER_PERSOON + 1))) l.sluit(); // de oudste gaat dicht
  const id = crypto.randomBytes(12).toString("base64url");
  const uit = new Readable({ read() {}, destroy(e, klaar) { dicht(); klaar(e); } });
  const schrijf = (s: string) => { if (uit.destroyed || uit.readableEnded) return; if (uit.readableLength > VOL) return l.sluit(); uit.push(s); };
  const dicht = () => { if (open.get(id) !== l) return; open.delete(id); for (const f of weg) f(l); };
  const l: Open = {
    id, wie, stand: "", gat: 0, laatst: 0,
    stuur: (o) => schrijf(`data: ${JSON.stringify(o)}\n\n`), teken: () => schrijf(": ..\n\n"),
    sluit() { dicht(); if (!uit.destroyed) uit.push(null); },
    leeft: () => tokenUser(token) === wie,
  };
  open.set(id, l); return { lijn: l, uit };
}

// ───────── Vers houden ─────────

const SNEL = 700, TRAAG = 10_000;
let straks: ReturnType<typeof setTimeout> | undefined, straksOp = 0;
function plan(over: number) {
  const op = Date.now() + over; if (straks && straksOp <= op) return;
  clearTimeout(straks); straksOp = op; straks = setTimeout(() => { straks = undefined; try { ronde(); } catch (e) { console.error("lijn:", (e as Error).message); } }, over); straks.unref();
}
/** Wie iets ziet wat net veranderde, hoort dat. Blijft er van alles binnenkomen (een import), dan steeds minder vaak, tot eens per tien seconden. */
function ronde() {
  let wacht = 0; const standen = new Map<number, string>();
  for (const l of open.values()) {
    const nu = Date.now(), over = l.laatst + l.gat - nu; if (over > 0) { wacht = Math.min(wacht || over, over); continue; }
    if (!standen.has(l.wie)) standen.set(l.wie, JSON.stringify(standVan(l.wie)));
    const stand = standen.get(l.wie)!; if (stand === l.stand) continue;
    l.gat = nu - l.laatst < 2 * l.gat + 1_000 ? Math.min(TRAAG, 2 * l.gat || SNEL) : 0;
    l.stand = stand; l.laatst = nu; l.stuur({ stand: JSON.parse(stand) });
  }
  if (wacht) plan(wacht + 5);
}
bijStand(() => { if (open.size) plan(SNEL); });

/** Wie is uitgelogd of er niet meer in mag, raakt zijn lijn kwijt; en is deze server de leider niet meer, dan gaat iedereen naar de nieuwe. */
export function controleer() {
  const leider = runtime.isLeader();
  for (const l of [...open.values()]) { try { if (leider && l.leeft()) l.teken(); else l.sluit(); } catch { l.sluit(); } }
}
export function lijnRoutes(app: FastifyInstance) {
  const timer = setInterval(controleer, LEEFT);
  timer.unref(); app.addHook("preClose", async () => { clearInterval(timer); clearTimeout(straks); straks = undefined; sluitLijnen(); });
  app.addHook("preHandler", requireAuth);
  app.get("/api/lijn", { exposeHeadRoute: false }, async (req, reply) => {
    if (afStoppen() || !runtime.isLeader() || open.size >= SAMEN) return reply.code(503).header("Retry-After", "3").send({ error: "Even geduld. Probeer het zo opnieuw." });
    const { lijn: l, uit } = maak(persoon(req), tokenFrom(req)), stand = standVan(l.wie);
    l.stand = JSON.stringify(stand); l.stuur({ lijn: l.id, stand });
    return reply.type("text/event-stream; charset=utf-8").header("X-Accel-Buffering", "no").send(uit);
  });
}
