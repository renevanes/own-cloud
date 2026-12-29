/**
 * De kant van de proefcloud die van aanbieder wisselt (overstap.ts). Een gewone cloud, op één kleine server, met alleen verzonnen gegevens: een notitie, een
 * afspraak, een contact en een bestand per plek. Wat erin staat volgt uit zijn eigen sleutel, dus op de volgende plek weet hij precies wat er moet zijn.
 *
 *  - Hij kijkt eerst na of alles van de vorige plekken er is, en schrijft dan zijn eigen gegevens op. Allemaal via de gewone app, dus elk antwoord zegt ook
 *    dat het veilig is opgeslagen.
 *  - Daarna telt hij door. Zo is op de volgende plek te zien of er niets ontbreekt wat bevestigd was.
 *  - Ziet hij dat zijn cloud ergens anders verderging, dan hoort hij niets meer aan te nemen. Dat probeert hij zelf.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { grens } from "../../grens.js";
import { request } from "../../verkeer.js";
import { lastSeq } from "../changelog.js";
import { deriveKey, parseKey } from "../crypto.js";
import type { ClusterService } from "../service.js";
import type { Melding } from "./soort.js";

interface Melder { zet(w: Partial<Melding>): void }
const snel = () => process.env.CLUSTER_FAST === "1", slaap = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const TEL = "proef_tel", MB = 1024 ** 2;

/** Wat er op plek `nr` wordt opgeschreven. */
export function gegevens(masterKey: string, nr: number) {
  const k = deriveKey(parseKey(masterKey), `proefgegevens:${nr}`), woord = k.toString("hex").slice(0, 16), start = Date.UTC(2030, 0, 1 + nr, 9);
  return { titel: `Proef ${nr + 1} ${woord}`, tekst: `Verzonnen tekst ${woord}, met een é en een €.`, mail: `${woord}@voorbeeld.invalid`, start, end: start + 3600e3, naam: `proef-${nr + 1}-${woord}.bin`, inhoud: crypto.createCipheriv("aes-256-ctr", k, Buffer.alloc(16)).update(Buffer.alloc(2 * MB)) };
}

interface Antwoord { status: number; json: any; body: Buffer }
/** Eén vraag aan de cloud op deze server. Zegt hij "nog niet bevestigd", dan dezelfde nog eens, zoals de app ook doet. */
export function maakVraag(poort: number, token: string) {
  return async (method: "GET" | "POST", pad: string, body?: Buffer | object, soort = "application/json", keer = 60): Promise<Antwoord> => {
    const nummer = crypto.randomUUID(), inhoud = body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body);
    for (let i = 1; ; i++) {
      const r = await request(`http://127.0.0.1:${poort}${pad}`, { method, headers: { authorization: `Bearer ${token}`, ...(inhoud ? { "content-type": soort } : {}), ...(method === "GET" ? {} : { "idempotency-key": nummer }) }, body: inhoud, signal: grens(120_000) });
      const b = Buffer.from(await r.body.arrayBuffer()); let json: any = null; try { json = JSON.parse(b.toString("utf8")); } catch { /* geen json */ }
      if (!json?.uncertain || i >= keer) return { status: r.statusCode, json, body: b };
      await slaap(1000);
    }
  };
}
type Vraag = ReturnType<typeof maakVraag>;
const goed = (r: Antwoord, wat: string) => { if (r.status !== 200) throw new Error(`${wat} geeft ${r.status}`); return r; };

/** Schrijft de gegevens van deze plek op. */
export async function schrijf(vraag: Vraag, g: ReturnType<typeof gegevens>) {
  goed(await vraag("POST", "/api/notities", { titel: g.titel, tekst: g.tekst }), "een notitie opslaan");
  goed(await vraag("POST", "/api/events", { title: g.titel, start: g.start, end: g.end }), "een afspraak opslaan");
  goed(await vraag("POST", "/api/contacts", { name: g.titel, email: g.mail }), "een contact opslaan");
  const grensje = `proef${crypto.randomBytes(12).toString("hex")}`;
  const lijf = Buffer.concat([Buffer.from(`--${grensje}\r\ncontent-disposition: form-data; name="file"; filename="${g.naam}"\r\ncontent-type: application/octet-stream\r\n\r\n`), g.inhoud, Buffer.from(`\r\n--${grensje}--\r\n`)]);
  const r = goed(await vraag("POST", "/api/bestanden/upload", lijf, `multipart/form-data; boundary=${grensje}`), "een bestand opslaan");
  if (!r.json?.[0]?.id) throw new Error("een bestand opslaan lukte niet");
}
/** Hoeveel van deze gegevens er zijn, tot en met de inhoud van het bestand. */
export async function telAanwezig(vraag: Vraag, g: ReturnType<typeof gegevens>): Promise<number> {
  const lijst = async (pad: string): Promise<any[]> => { const { json } = goed(await vraag("GET", pad), pad.split("?")[0]); return Array.isArray(json) ? json : json.items; };
  const n = (await lijst("/api/notities")).find((x) => x.titel === g.titel), b = (await lijst("/api/bestanden?aantal=200")).find((x) => x.naam === g.naam);
  return [
    !!n && (await vraag("GET", `/api/notities/${n.id}`)).json?.tekst === g.tekst,
    (await lijst(`/api/events?from=${g.start - 1}&to=${g.end + 1}`)).some((x) => x.title === g.titel && Number(x.start) === g.start),
    (await lijst("/api/contacts")).some((x) => x.name === g.titel && x.email === g.mail),
    !!b && (await vraag("GET", `/api/bestanden/${b.id}/inhoud/x`)).body.equals(g.inhoud),
  ].filter(Boolean).length;
}
export const PER_PLEK = 4;

export async function alsProefcloud(svc: ClusterService, melder: Melder, poort: number, nr: number, open: () => Promise<void>) {
  // Alleen op deze server zelf: hier was hij al klaar. Wordt hij uit en weer aangezet, dan is hij de oude.
  const eerder = path.join(svc.dataDir, "proef.json");
  if (fs.existsSync(eerder)) return alsOude(svc, melder, maakVraag(poort, (JSON.parse(fs.readFileSync(eerder, "utf8")) as { token: string }).token), true);
  while (!(svc.raft.isLeader() && svc.leaderInit)) await slaap(500);
  await open();
  const { createToken } = await import("../../auth.js"), token = createToken(undefined, "Proefcloud"), vraag = maakVraag(poort, token), van = (i: number) => gegevens(svc.cfg.masterKey!, i);
  melder.zet({ stap: "nakijken" });
  let er = 0, tel = Number(svc.getSetting(TEL) || 0);
  const vond = tel;
  for (let i = 0; i < nr; i++) er += await telAanwezig(vraag, van(i));
  if (er === nr * PER_PLEK) { await schrijf(vraag, van(nr)); if (await telAanwezig(vraag, van(nr)) !== PER_PLEK) throw new Error("wat er net is opgeslagen, komt niet goed terug"); }
  while (!(await svc.waitDurable())) await slaap(1000);
  fs.writeFileSync(eerder, JSON.stringify({ token }), { mode: 0o600 });
  melder.zet({ stap: "klaar", seq: lastSeq(svc.db!), proef: { hoort: nr * PER_PLEK, er, vond }, tel });
  while (!svc.raft.opgevolgd) {
    try { svc.setSettingRaw(TEL, String(tel + 1)); if (await svc.waitDurable()) melder.zet({ tel: ++tel }); } catch { /* even geen leider, of net op slot */ }
    await slaap(snel() ? 200 : 2000);
  }
  // Hier bleef de oude gewoon aanstaan, omdat deze aanbieder geen server uit kan zetten.
  await alsOude(svc, melder, vraag, false);
}

/** De oude cloud, terwijl hij ergens anders verderging. Hij hoort op slot te gaan en daarna alles te weigeren. */
async function alsOude(svc: ClusterService, melder: Melder, vraag: Vraag, herstart: boolean) {
  const begin = Date.now(); let leidde = false;
  if (herstart) melder.zet({ stap: "terug" });
  while (!svc.raft.opgevolgd) { leidde ||= herstart && svc.raft.isLeader(); await slaap(100); }
  const na = Date.now() - begin;
  let nam = false;
  try { svc.setSettingRaw(TEL, "0"); nam = true; } catch { /* zo hoort het */ }
  const r = await vraag("POST", "/api/notities", { titel: "Dit mag niet meer", tekst: "x" }, undefined, 1);
  if (nam || r.status < 400) throw new Error("de oude cloud nam na het slot nog iets aan");
  melder.zet({ stap: "slot", slot: { na, leidde } });
}
