/** Een nagebootste winkel met stijlen (src/stijlen/winkel.ts): dezelfde bestanden als de echte uitgave, ondertekend met een weggooisleutel. */
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { KOP, leesMap, maakPakket, uitgegeven, type Stijl, type Uitgegeven } from "../../src/stijlen/pakket.js";
import { bron, vergeet } from "../../src/stijlen/winkel.js";
import { lokaalVoorTests } from "../../src/veiligophalen.js";

export async function stijlwinkel() {
  const paar = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }), st = { stuk: false, vragen: [] as string[] };
  const bestanden = new Map<string, Buffer>(), lijst = new Map<string, Uitgegeven>();
  const srv = http.createServer((q, s) => { const naam = q.url!.slice(1), b = bestanden.get(naam); st.vragen.push(naam); s.writeHead(st.stuk ? 502 : b ? 200 : 404); s.end(st.stuk ? "" : b); });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r)); srv.unref();
  bron.adres = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`; bron.sleutels = [paar.publicKey.export({ format: "jwk" }) as { n: string; e: string }]; lokaalVoorTests(true); vergeet();
  function teken() { const tekst = KOP + JSON.stringify([...lijst.values()]); bestanden.set("stijlen.json", Buffer.from(JSON.stringify({ lijst: tekst, handtekening: crypto.sign("sha256", Buffer.from(tekst), paar.privateKey).toString("base64") }))); }
  /** Geeft een stijl uit: Rapport onder een andere naam, met wat je erin wijzigt. */
  function geefUit(id: string, anders: Partial<Stijl> = {}, css = "") {
    const { stijl, bestanden: van } = leesMap(path.resolve("stijlen"), "rapport"), eigen = new Map(van);
    eigen.set("stijl.css", Buffer.from(`${van.get("stijl.css")!.toString().replaceAll("data-skin=rapport", `data-skin=${id}`)}\n${css && `:root[data-skin=${id}] { ${css} }`}`));
    const { data, ...u } = uitgegeven(maakPakket({ ...stijl, id, versie: 1, naam: "Proefstijl", over: { nl: "Een stijl om te proeven.", en: "A style to try." }, ...anders }, eigen));
    bestanden.set(u.bestand, data); lijst.set(id, u); teken(); return u;
  }
  teken();
  return { st, bestanden, geefUit, /** De cloud weet niet meer wat er in de winkel stond, zoals na een herstart. */ vergeet, dicht: () => { bron.adres = "uit"; vergeet(); srv.close(); } };
}
