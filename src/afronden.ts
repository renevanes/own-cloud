/**
 * Netjes stoppen, en doorgaan na een kleine fout.
 *
 * Bij het bijwerken en herstarten vraagt Docker om te stoppen en wacht tien seconden. Nieuwe bezoekers komen er dan niet meer in, wat bezig is
 * mag af: opslaan, een foto versturen, een mail die net de deur uit gaat. Wat vanzelf nooit klaar is (meeluisteren naar nieuws) telt niet mee.
 */
import type { FastifyInstance } from "fastify";

/** Ruim onder de tien seconden van Docker. */
export const AFRONDEN_MS = 7_000;
const bezig = new Set<object>();
let stopt = false;
export const afStoppen = () => stopt;
export const nogBezig = () => bezig.size;

/** Werk dat bij het stoppen eerst af moet. */
export async function rondAf<T>(werk: Promise<T>): Promise<T> {
  const k = {}; bezig.add(k);
  try { return await werk; } finally { bezig.delete(k); }
}

const luisteraars = new Set<FastifyInstance>();
/** Een lijn die open blijft (src/lijn) is nooit klaar: daar wachten we niet op. */
const OPEN = /^\/api\/lijn(?:\?|$)/;
/** Wat er nog moet gebeuren zodra we gaan stoppen, zoals bewaren wat mensen net typten. */
const eerst: (() => unknown)[] = [];
export const bijStoppen = (f: () => unknown) => void eerst.push(f);
/** Telt elk verzoek mee tot het antwoord weg is, of de bezoeker. */
export function installAfronden(app: FastifyInstance) {
  luisteraars.add(app); app.addHook("onClose", async () => { luisteraars.delete(app); });
  app.addHook("onRequest", async (req, reply) => {
    if (OPEN.test(req.url)) return;
    const k = {}; bezig.add(k);
    reply.raw.once("close", () => bezig.delete(k));
  });
  app.addHook("onSend", async (_req, reply, inhoud) => {
    if (stopt) reply.header("connection", "close");
    return inhoud;
  });
}

export async function rondAlles(ms = AFRONDEN_MS): Promise<number> {
  stopt = true;
  for (const a of luisteraars) { a.server.close(); a.server.closeIdleConnections(); }
  const eind = Date.now() + ms;
  for (const f of eerst) try { const r = f(); if (r instanceof Promise) void rondAf(r).catch(() => { /* dan zonder */ }); } catch (e) { console.error("stoppen:", (e as Error).message); }
  while (bezig.size && Date.now() < eind) await new Promise((r) => setTimeout(r, 25));
  return bezig.size;
}
let bezigMetStoppen = false;
export async function stopNetjes(code = 0) {
  if (bezigMetStoppen) return;
  bezigMetStoppen = true;
  const over = await rondAlles().catch(() => 0);
  if (over) console.warn(`Gestopt terwijl er nog ${over} dingen bezig waren.`);
  process.exit(code);
}

/** De andere kant hing op of was even weg. Dat raakt één verbinding, nooit de rest. */
const VERBINDING = new Set(["ECONNRESET", "EPIPE", "ETIMEDOUT", "ECONNREFUSED", "ECONNABORTED", "EHOSTUNREACH", "ENETUNREACH", "ENOTFOUND", "EAI_AGAIN", "ERR_STREAM_PREMATURE_CLOSE", "ERR_STREAM_WRITE_AFTER_END", "UND_ERR_SOCKET", "UND_ERR_ABORTED", "UND_ERR_BODY_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_CONNECT_TIMEOUT"]);
export const alleenVerbinding = (e: unknown) => VERBINDING.has(String((e as { code?: unknown } | null)?.code ?? ""));

/** Hier haakt problemen.ts op in: ook een fout buiten een verzoek om is dan door te geven. */
export const foutHaak: { bewaar?: (soort: string, e: unknown, stopt: boolean) => void } = {};
const onthoud = (soort: string, e: unknown, stopt = false) => { try { foutHaak.bewaar?.(soort, e, stopt); } catch { /* het melden mag zelf niets stukmaken */ } };

let geschreven = 0, sinds = 0;
const schrijf = (soort: string, e: unknown) => {
  // Een fout die steeds terugkomt mag het logboek niet laten vollopen: hooguit twintig per minuut.
  const nu = Date.now();
  if (nu - sinds > 60_000) { sinds = nu; geschreven = 0; }
  if (geschreven++ < 20) console.error(`${soort}:`, e instanceof Error ? e.stack ?? e.message : e);
};
/**
 * Een vergeten fout in één onderdeel stopt het programma niet meer: hij komt in het logboek en de rest gaat door. Een echte programmafout in
 * lopende code laat het programma nog wel opnieuw beginnen, want dan is niet meer zeker wat er in het geheugen klopt.
 */
export function vangFouten() {
  process.on("unhandledRejection", (e) => { schrijf("vergeten-fout", e); onthoud("op de achtergrond", e); });
  process.on("uncaughtException", (e) => {
    if (alleenVerbinding(e)) return schrijf("verbinding-weg", e);
    console.error(e); onthoud("de server stopte", e, true); process.exit(1);
  });
}
