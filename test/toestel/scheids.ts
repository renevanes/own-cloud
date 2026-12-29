/**
 * Een cloud met twee servers voor de proef waarin de telefoon meebeslist (telefoon.ts). De servers draaien op de computer, in hun gewone tempo; de telefoon belt ze via
 * 10.0.2.2, want alleen dan gelden de regels van Android voor een telefoon die slaapt. Een doorgeefluik ertussen zet dat adres in de antwoorden en onthoudt wie er belde.
 */
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { api, killAll, nodeDirs, pidOf, readDb, startFirstNode, waitFor, zetWachtwoord } from "../helpers/cluster.js";

/** Zo heet de computer op het nagebootste toestel. */
const COMPUTER = process.env.TOESTEL_COMPUTER ?? "10.0.2.2";
export interface Meebeslisser { id: string; naam: string; stemt: boolean; er: boolean }

export async function tweeServers() {
  process.env.EIGEN_ECHT_TEMPO = "1";
  const basis = fs.mkdtempSync(path.join(os.tmpdir(), "toestel-scheids-")), pw = "vier losse woorden achterelkaar", h = await startFirstNode(basis, { minDataNodes: 2, witnesses: 0, autoReplaceAfterMin: 600 }), luiken: http.Server[] = [];
  delete process.env.EIGEN_ECHT_TEMPO;
  const stop = () => { for (const l of luiken) { l.close(); l.closeAllConnections(); } killAll(h); fs.rmSync(basis, { recursive: true, force: true }); };
  try {
    await waitFor("twee servers", () => (readDb(nodeDirs(h)["n-first"], (d) => d.prepare("SELECT COUNT(*) FROM nodes WHERE status = 'ready'").pluck().get() as number) ?? 0) === 2, 240_000, 500);
    await zetWachtwoord(h, pw);
    const alle = readDb(nodeDirs(h)["n-first"], (d) => d.prepare("SELECT id, api_url FROM nodes WHERE kind = 'data'").all() as { id: string; api_url: string }[])!, eerste = alle.find((x) => x.id === "n-first")!, reserve = alle.find((x) => x !== eerste)!;
    let hier = eerste.api_url, vragen = 0;
    const token = (await waitFor("inloggen", async () => { const r = await api(hier, "/api/login", { method: "POST", body: { password: pw } }); return r.status === 200 && r; })).json.token;
    const vraag = (p: string, method = "GET", body?: unknown) => api(hier, p, { token, method, body, timeout: 10_000 });
    const naarBuiten = new Map<string, string>(), vertaal = (t: string) => [...naarBuiten].reduce((s, [a, b]) => s.replaceAll(a, b), t);
    for (const s of alle) {
      const l = http.createServer(async (req, res) => {
        vragen++;
        const stukken: Buffer[] = []; for await (const d of req) stukken.push(d as Buffer);
        const door = http.request(s.api_url + req.url!, { method: req.method, headers: req.headers }, async (r) => {
          const uit: Buffer[] = []; try { for await (const d of r) uit.push(d as Buffer); } catch { res.destroy(); return; }
          const tekst = vertaal(Buffer.concat(uit).toString()); res.writeHead(r.statusCode!, { "content-type": "application/json", "content-length": Buffer.byteLength(tekst) }); res.end(tekst);
        });
        door.on("error", () => res.destroy()); res.on("close", () => door.destroy()); door.end(Buffer.concat(stukken));
      });
      l.requestTimeout = 0; l.keepAliveTimeout = 600_000; await new Promise<void>((k) => l.listen(0, "127.0.0.1", k)); luiken.push(l);
      naarBuiten.set(s.api_url, `http://${COMPUTER}:${(l.address() as { port: number }).port}`);
    }
    return {
      stop, vragen: () => vragen,
      koppel: async (naam: string) => JSON.parse(vertaal((await vraag("/api/cluster/telefoon", "POST", { naam })).text)) as { id: string },
      ontkoppel: (id: string) => vraag(`/api/cluster/telefoon/${id}`, "DELETE"),
      stand: async () => (await vraag("/api/cluster/telefoon")).json as { telefoons: Meebeslisser[] },
      /** De stroom valt uit: de hoofdserver zegt niets meer, en de rest van de proef praat met de reserve. */
      hoofdserverWeg: () => { process.kill(-pidOf(h, "n-first")!, "SIGSTOP"); hier = reserve.api_url; },
      reserveLeidt: async () => ((await vraag("/api/cluster/status")).json.nodes as { id: string; isLeader?: boolean }[]).some((n) => n.id === reserve.id && n.isLeader),
      hoofdserverTerug: () => { process.kill(-pidOf(h, "n-first")!, "SIGCONT"); },
      bewaart: async (titel: string) => (await vraag("/api/notities", "POST", { titel, tekst: "x" })).status < 300,
    };
  } catch (e) { stop(); throw e; }
}
