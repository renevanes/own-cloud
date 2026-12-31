/**
 * Zolang een server zijn database terughaalt, draait de cloud zelf nog niet. Dat kan minuten duren. Dit kleine loket antwoordt intussen op
 * beide poorten, zodat iedereen weet wat er aan de hand is:
 *  - de webserver stuurt bezoekers door naar de andere server (`/healthz?klaar=1` zegt "nog niet", zie `opvang` in cloudinit.ts);
 *  - de andere servers zien aan `bezig` dat deze bezig is, en starten hem niet opnieuw (stil.ts); dan begon het terughalen van voren af aan;
 *  - de updater op de server wacht hooguit vijf minuten op `/healthz` en zet anders de vorige versie terug, met hetzelfde gevolg. Draait het
 *    terughalen al een paar minuten zonder fout, dan zeggen we daar dus dat het goed gaat.
 * Lukt het luisteren niet, dan gaat het terughalen gewoon door.
 */
import http from "node:http";

/** Zo lang moet het terughalen goed gaan voordat de updater "gezond" hoort. Ruim binnen zijn grens van vijf minuten. */
export const GOED_NA_MS = 3.5 * 60_000;

export interface Loket { poorten: number[]; /** Het terughalen staat stil omdat de schijf te vol is. */ vol: boolean; dicht(): Promise<void> }

const VOLPAGINA = (zin: string) => `<!doctype html><html lang="nl"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="refresh" content="60"><title>Eigen Cloud</title><body style="font:18px/1.5 system-ui,sans-serif;max-width:30em;margin:20vh auto;padding:0 1.5em"><h1 style="font-size:1.4em">Je cloud heeft te weinig ruimte</h1><p>${zin}</p><p lang="en">The disk of your server is too full to bring your data back. Give the server a larger disk at your provider, and it continues by itself. Or restore your cloud on a new server with your recovery sheet.</p></body></html>`;

export async function openLoket(o: { id: string; version: string; clusterPort: number; httpPort: number; goedNaMs?: number }): Promise<Loket> {
  const sinds = Date.now();
  const json = (res: http.ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store", "connection": "close", ...(status === 503 ? { "retry-after": "5" } : {}) });
    res.end(JSON.stringify(body));
  };
  const nogNiet = { error: "Je cloud haalt je gegevens terug en is zo weer klaar", bezig: "herstel" };
  // Eén server en geen ruimte: dan komt de cloud niet vanzelf terug, en is dit de enige plek waar je het hoort.
  const teVol = { error: "De schijf van je server is te vol om je gegevens terug te halen. Geef de server bij je aanbieder een grotere schijf, dan gaat hij vanzelf verder. Of zet je cloud met je herstelblad terug op een nieuwe server.", bezig: "herstel", vol: true };
  const loket: Loket = { poorten: [], vol: false, dicht: async () => {} };
  const cluster = http.createServer((req, res) => {
    req.resume();
    if (req.url === "/cluster/health") json(res, 200, { ok: true, id: o.id, role: "herstel", version: o.version, bezig: "herstel", sinds, ...(loket.vol ? { vol: true } : {}) });
    else json(res, 503, nogNiet);
  });
  const web = http.createServer((req, res) => {
    req.resume();
    const goed = req.url === "/healthz" && Date.now() - sinds > (o.goedNaMs ?? GOED_NA_MS);
    if (!goed && loket.vol && req.method === "GET" && /text\/html/.test(req.headers.accept ?? "")) {
      res.writeHead(503, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", connection: "close", "retry-after": "60" });
      return void res.end(VOLPAGINA(teVol.error));
    }
    json(res, goed ? 200 : 503, goed ? { ok: true, bezig: "herstel" } : loket.vol ? teVol : nogNiet);
  });
  const open: http.Server[] = [], poorten = loket.poorten;
  for (const [server, poort] of [[cluster, o.clusterPort], [web, o.httpPort]] as const) {
    const gelukt = await new Promise<boolean>((klaar) => {
      server.once("error", (e) => { console.warn(`Loket op poort ${poort} lukt niet: ${e.message}`); klaar(false); });
      server.listen(poort, "0.0.0.0", () => klaar(true));
    });
    if (gelukt) { server.on("error", () => {}); open.push(server); poorten.push((server.address() as { port: number }).port); }
  }
  return Object.assign(loket, {
    // Pas verder als beide poorten echt vrij zijn: de cloud gaat er meteen daarna zelf op luisteren.
    dicht: async () => { await Promise.all(open.map((s) => new Promise<void>((klaar) => { s.close(() => klaar()); s.closeAllConnections(); }))); },
  });
}

/** Vraagt de server zelf wat hij doet. Los van de lus van de leider: een dode server antwoordt pas na seconden niet. */
export const vraagStand = async (n: { cluster_url: string | null }): Promise<"terughalen" | "vol" | "draait" | null> => {
  const r = await fetch(`${n.cluster_url}/cluster/health`, { signal: AbortSignal.timeout(4000) }).then((x) => x.json() as Promise<{ bezig?: string; vol?: boolean }>, () => null);
  return r ? (r.bezig === "herstel" ? (r.vol ? "vol" : "terughalen") : "draait") : null;
};
