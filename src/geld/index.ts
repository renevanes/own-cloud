/**
 * Je geld volgen: wat komt er nog binnen, wat moet je nog betalen, je btw per kwartaal, en betalingen afvinken met een bankafschrift.
 * Er is geen verbinding met je bank: jij leest een afschrift in, en betalen doe je zelf in je bankapp.
 */
import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import qrcode from "qrcode";
import { dagHier } from "../dag.js";
import { uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { bedrijfVan, openFacturen } from "../facturen/index.js";
import { ibanGoed } from "../facturen/rekenen.js";
import { onderdeelAan } from "../gebruik/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { hier, meerZaken, moetZaak, openZaak, perZaak, zaakVan, zetZaak } from "../omgevingen/zaken.js";
import { parseDay } from "../taken/store.js";
import { listUsers } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";
import { fail, werkSetup, OPEN_UREN } from "../werk/basis.js";
import { plat } from "../zoeken.js";
import { leesAfschrift, type BankRegel } from "./bank.js";
import { aangifteVan, btwOverzicht, kwartaalVan, zetAangifte, periode, vorig } from "./btw.js";

export const GELD_FEATURE = "geld-v1";
registreerVertrek({ id: "geld", naam: "Btw en herinneringen", tabellen: ["factuur_herinneringen"] });
registreerVertrek({ id: "geld-eigen", naam: "Bankafschriften en gedane btw-aangiften", eigen: true, tabellen: ["bank_regels", "btw_aangiften"] });
registreerSoort({ id: "werk.telaat", onderdeel: "werk", naam: "Een klant betaalt te laat", uitleg: "Een week na de dag waarop je factuur betaald moest zijn.",
  doen: ["Kijk op je bankrekening of het geld er toch is. Zo ja, zet de factuur dan op betaald.", "Is het er niet? Open de factuur en kies Herinnering sturen."], knop: "Naar de factuur",
  nu: (m) => (openFacturen(m.user_id, true).some((f) => f.id === m.sleutel?.split(":")[1]) ? { klaar: false, tekst: "Deze factuur staat nog open." } : { klaar: true, tekst: "Deze factuur staat niet meer open." }) });
registreerSoort({ id: "werk.betalen", onderdeel: "werk", naam: "Een factuur op tijd betalen", uitleg: "Drie dagen voordat een factuur van een leverancier betaald moet zijn.",
  doen: ["Betaal de factuur in de app van je bank.", "Zet hem daarna op betaald, dan verdwijnt hij van de lijst."], knop: "Naar wat je moet betalen",
  nu: (m) => (teBetalen(m.user_id).some((r) => r.id === m.sleutel?.split(":")[1]) ? { klaar: false, tekst: "Deze factuur staat nog open." } : { klaar: true, tekst: "Deze factuur staat niet meer open." }) });
registreerSoort({ id: "werk.btw", onderdeel: "werk", naam: "Btw-aangifte doen", uitleg: "In de maand na elk kwartaal, en nog eens vijf dagen voor het einde.",
  doen: ["Kijk of alle facturen en bonnen van het kwartaal erin staan.", "Neem de bedragen over in je aangifte bij de Belastingdienst, en betaal op tijd."], knop: "Naar je btw" });
registreerSoort({ id: "werk.factureren", onderdeel: "werk", naam: "Uren van vorige maand factureren", uitleg: "Rond de achtste, want een factuur moet er voor de vijftiende zijn.", standaard: { belang: "stil" },
  doen: ["Kijk van welke klant er nog uren openstaan.", "Maak er een factuur van en verstuur hem."], knop: "Naar je facturen" });

const vandaag = () => dagHier();
const erbij = (dag: string, n: number) => new Date(Date.parse(`${dag}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const dicht = () => runtime.featuresBlocked() || runtime.featureMissing(GELD_FEATURE);

// ───────── Te betalen ─────────

interface TeBetalen { id: string; leverancier: string; nummer: string; datum: string; vervalt: string | null; incl: number; valuta: string; iban: string; betalen: string; gelezen: string }
const teBetalen = (me: number) => db.prepare(`SELECT id, leverancier, nummer, datum, vervalt, incl, valuta, iban, betalen, gelezen FROM inkoop WHERE user_id = ? AND status = 'goed' AND betaald IS NULL AND betalen = 'zelf' AND incl > 0${hier(me, "inkoop", "inkoop.id")} ORDER BY COALESCE(vervalt, datum), gemaakt`).all(me) as TeBetalen[];
/** Wat een bankapp uit de QR-code leest (EPC069-12). */
const betaalCode = (r: TeBetalen) => r.valuta === "EUR" && ibanGoed(r.iban) && r.incl < 1e11 ? ["BCD", "002", "1", "SCT", "", r.leverancier.slice(0, 70), r.iban, `EUR${(r.incl / 100).toFixed(2)}`, "", "", r.nummer.slice(0, 140)].join("\n") : null;

// ───────── Bij welke factuur hoort deze betaling? ─────────

interface Doel { wat: "factuur" | "inkoop"; id: string; bedrag: number; titel: string; sub: string; /** De factuur is hiermee niet helemaal betaald. */ deel?: boolean }
interface Voorstel { doelen: Doel[]; zeker: boolean }
type Kandidaat = Doel & { nummer: string; naam: string; ibans: string[]; vanaf: string };
const kaal = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const RUIS = /^(vof|stichting|holding|het|van|den|der|the|and)$/;
const woorden = (s: string) => plat(s).replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w.length > 2 && !RUIS.test(w));
const lijktOp = (a: string, b: string) => { const x = new Set(woorden(a)); return woorden(b).some((w) => x.has(w)); };

function kandidaten(me: number): Kandidaat[] {
  const uit: Kandidaat[] = openFacturen(me).map((f) => ({ wat: "factuur", id: f.id, bedrag: f.open, titel: f.naam, sub: f.nummer, nummer: f.nummer, naam: f.naam, ibans: [], vanaf: f.datum }));
  for (const r of db.prepare(`SELECT i.id, i.leverancier, i.nummer, i.datum, i.incl, i.iban, l.kenmerken FROM inkoop i LEFT JOIN leveranciers l ON l.id = i.leverancier_id WHERE i.user_id = ? AND i.status = 'goed' AND i.betaald IS NULL AND i.incl <> 0 AND i.valuta = 'EUR'${hier(me, "inkoop", "i.id")} ORDER BY i.datum`).all(me) as { id: string; leverancier: string; nummer: string; datum: string; incl: number; iban: string; kenmerken: string | null }[])
    uit.push({ wat: "inkoop", id: r.id, bedrag: -r.incl, titel: r.leverancier, sub: r.nummer, nummer: r.nummer, naam: r.leverancier, ibans: [r.iban, ...(JSON.parse(r.kenmerken ?? "[]") as string[]).filter((k) => k.startsWith("i:")).map((k) => k.slice(2))].filter(Boolean), vanaf: r.datum });
  return uit;
}
const doelVan = ({ wat, id, bedrag, titel, sub }: Kandidaat): Doel => ({ wat, id, bedrag, titel, sub });
/** Het nummer van de factuur telt het zwaarst, dan het bedrag met de rekening of de naam. Blijven er twee over, dan kiezen wij niet. */
function voorstel(r: BankRegel, alle: Kandidaat[]): Voorstel | null {
  const tekst = kaal(r.tekst), past = alle.filter((k) => Math.sign(k.bedrag) === Math.sign(r.bedrag) && r.dag >= erbij(k.vanaf, -7) && r.dag <= erbij(k.vanaf, 400));
  const heeft = (nummer: string) => { const n = kaal(nummer); return n.length >= 4 && /\d/.test(n) && tekst.includes(n); };
  let genoemd = past.filter((k) => heeft(k.nummer)); genoemd = genoemd.filter((k) => !genoemd.some((x) => x !== k && kaal(x.nummer) !== kaal(k.nummer) && kaal(x.nummer).includes(kaal(k.nummer))));
  if (genoemd.length && genoemd.reduce((n, k) => n + k.bedrag, 0) === r.bedrag) return { doelen: genoemd.map(doelVan), zeker: true };
  const gelijk = past.filter((k) => k.bedrag === r.bedrag), kent = (k: Kandidaat) => (r.iban && k.ibans.includes(r.iban)) || lijktOp(`${r.naam} ${r.tekst}`, k.naam), bekend = gelijk.filter(kent);
  if (genoemd.length === 1 && genoemd[0].wat === "factuur" && r.bedrag < genoemd[0].bedrag) return { doelen: [{ ...doelVan(genoemd[0]), bedrag: r.bedrag, deel: true }], zeker: false };
  if (genoemd.length) return null;
  // Elke maand hetzelfde bedrag van dezelfde leverancier: de factuur die er het dichtst bij ligt.
  const dichtst = (l: Kandidaat[]) => [...l].sort((a, b) => Math.abs(Date.parse(a.vanaf) - Date.parse(r.dag)) - Math.abs(Date.parse(b.vanaf) - Date.parse(r.dag)))[0];
  if (bekend.length) return bekend.length === 1 || bekend.every((k) => k.wat === "inkoop") ? { doelen: [doelVan(dichtst(bekend))], zeker: bekend.length === 1 } : null;
  return gelijk.length === 1 && gelijk[0].wat === "factuur" ? { doelen: [doelVan(gelijk[0])], zeker: false } : null;
}
type Rij = BankRegel & { status: "open" | "klaar" | "over"; doel: string };
/** Elke factuur staat bij hooguit één betaling. */
function metVoorstel(me: number, rijen: Rij[]) {
  let over = kandidaten(me); const uit = new Map<string, Voorstel>();
  for (const zeker of [true, false]) for (const r of rijen) { if (uit.has(r.id)) continue; const v = voorstel(r, over); if (v && v.zeker === zeker) { uit.set(r.id, v); over = over.filter((k) => !v.doelen.some((d) => d.id === k.id)); } }
  return uit;
}
const openRijen = (me: number) => db.prepare(`SELECT * FROM bank_regels WHERE user_id = ? AND status = 'open'${hier(me, "bank", "rekening")} ORDER BY dag, id`).all(me) as Rij[];
const laatsteDag = (me: number) => db.prepare(`SELECT MAX(dag) FROM bank_regels WHERE user_id = ?${hier(me, "bank", "rekening")}`).pluck().get(me) ?? null;
const bankRij = (me: number, id: string) => { const r = db.prepare("SELECT * FROM bank_regels WHERE user_id = ? AND id = ?").get(me, id) as Rij | undefined; if (!r) throw fail(404, "Deze betaling bestaat niet meer"); return r; };
function vink(me: number, r: Rij, doelen: Pick<Doel, "wat" | "id" | "bedrag">[]) {
  const doel = doelen.map((d) => {
    if (d.wat === "inkoop") { if (!db.prepare("UPDATE inkoop SET betaald = ?, gewijzigd = ? WHERE id = ? AND user_id = ? AND status = 'goed' AND betaald IS NULL").run(r.dag, Date.now(), d.id, me).changes) throw fail(409, "Deze factuur is al betaald"); return { wat: d.wat, id: d.id }; }
    const f = openFacturen(me).find((x) => x.id === d.id); if (!f) throw fail(409, "Deze factuur is al betaald");
    const betaling = crypto.randomUUID(); db.prepare("INSERT INTO factuur_betalingen (id,user_id,factuur_id,dag,bedrag,gemaakt) VALUES (?,?,?,?,?,?)").run(betaling, me, d.id, r.dag, Math.min(d.bedrag, f.open), Date.now()); return { wat: d.wat, id: d.id, betaling };
  });
  db.prepare("UPDATE bank_regels SET status = 'klaar', doel = ? WHERE user_id = ? AND id = ?").run(JSON.stringify(doel), me, r.id);
}

/** Eind januari 2027 gaat het nog over het vierde kwartaal van 2026; is die aangifte gedaan, dan over het lopende. */
export function huidigKwartaal(me: number, dag: string) {
  const nu = kwartaalVan(dag), v = vorig(nu.jaar, nu.kwartaal);
  return dag <= periode(v.jaar, v.kwartaal).voor && !aangifteVan(me, v.jaar, v.kwartaal) && heeftIets(me, v.jaar, v.kwartaal) ? v : nu;
}
function heeftIets(me: number, jaar: number, kwartaal: number) {
  const p = periode(jaar, kwartaal);
  return !!db.prepare(`SELECT 1 FROM facturen WHERE user_id = ? AND definitief IS NOT NULL AND datum BETWEEN ? AND ?${hier(me, "maker", "maker")} UNION ALL SELECT 1 FROM inkoop WHERE user_id = ? AND status = 'goed' AND datum BETWEEN ? AND ?${hier(me, "inkoop", "inkoop.id")} LIMIT 1`).get(me, p.van, p.tot, me, p.van, p.tot);
}

// ───────── Meldingen ─────────

const gekeken = new Map<number, number>();
export const vergeetGeldRonde = () => gekeken.clear();
export function geldRonde(nu = Date.now()) {
  if (!runtime.isLeader() || dicht() || !onderdeelAan("werk")) return;
  const dag = dagHier(nu), d = Number(dag.slice(8));
  for (const { id: me } of listUsers().filter((u) => u.status === "active")) {
    if ((gekeken.get(me) ?? 0) > nu - 6 * 36e5) continue; gekeken.set(me, nu); if (!onderdeelAan("werk", me)) continue;
    const taal = taalVoor(me), zeg = (s: string) => vertaalBericht(taal, s, { los: true }), geld = (c: number) => (c / 100).toLocaleString(taal === "en" ? "en-GB" : "nl-NL", { style: "currency", currency: "EUR" });
    for (const f of openFacturen(me)) if (f.vervalt <= erbij(dag, -7) && f.vervalt > erbij(dag, -60)) meld(me, "werk.telaat", { titel: zeg("Nog niet betaald"), tekst: `${f.naam}, ${f.nummer}, ${geld(f.open)}`, vertaald: true, link: `werk/factuur/${f.id}`, sleutel: `telaat:${f.id}` }, nu);
    for (const r of teBetalen(me)) if (r.vervalt && r.vervalt <= erbij(dag, 3) && r.vervalt > erbij(dag, -14)) meld(me, "werk.betalen", { titel: zeg("Een factuur betalen"), tekst: `${r.leverancier}, ${(r.incl / 100).toLocaleString(taal === "en" ? "en-GB" : "nl-NL", { style: "currency", currency: r.valuta })}`, vertaald: true, link: "werk/betalen", sleutel: `betalen:${r.id}` }, nu);
    // Elk bedrijf doet zijn eigen aangifte, met een eigen seintje.
    perZaak(me, (z) => {
    const k = huidigKwartaal(me, dag), p = periode(k.jaar, k.kwartaal), van = z ? `${z.naam}: ` : "", ander = z && z.maker !== me ? `:${z.id}` : "";
    if (p.tot < dag && !bedrijfVan(me).kor) for (const [vanaf, s] of [[erbij(p.tot, 5), "eerst"], [erbij(p.voor, -5), "laatst"]]) if (dag >= vanaf) meld(me, "werk.btw", { titel: zeg("Btw-aangifte doen"), tekst: van + zeg(`De bedragen over kwartaal ${k.kwartaal} staan klaar.`), vertaald: true, link: "werk/btw", sleutel: `btw:${k.jaar}-${k.kwartaal}:${s}${ander}` }, nu);
    });
    if (d >= 8 && d <= 20) {
      const n = db.prepare(`SELECT COALESCE(SUM(minuten),0) FROM uren WHERE user_id = ? AND klant_id IS NOT NULL AND ${OPEN_UREN} AND dag < ? AND dag >= ?`).pluck().get(me, `${dag.slice(0, 8)}01`, erbij(dag, -90)) as number;
      if (n) meld(me, "werk.factureren", { titel: zeg("Uren van vorige maand"), tekst: zeg("Er staan nog uren open die op een factuur kunnen."), vertaald: true, link: "werk/facturen", sleutel: `factureren:${dag.slice(0, 7)}` }, nu);
    }
  }
}

// ───────── De app ─────────

const dag = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" }, jaar = integer(2000, 2100), kwartaal = integer(1, 4), nr = { type: "string", pattern: "^[0-9a-f]{32}$" };
export function geldRoutes(app: FastifyInstance) {
  werkSetup(app);
  app.addHook("preHandler", async (req, reply) => {
    if (!["GET", "HEAD"].includes(req.method) && dicht()) return reply.code(503).header("Retry-After", "30").send({ error: "Je servers worden nog bijgewerkt. Je geld volgen kan zodra alle dataservers de nieuwste versie draaien." });
  });
  // Btw en bankafschriften gaan altijd over één bedrijf.
  app.addHook("preHandler", async (req) => { if (/^\/api\/(bank|geld\/btw)\b/.test(req.url)) moetZaak(uid(req)); });
  app.get<{ Querystring: { vandaag?: string } }>("/api/geld", { schema: { querystring: object({ vandaag: dag }) } }, async (req) => {
    const me = uid(req), nu = req.query.vandaag ?? vandaag(), f = openFacturen(me), b = teBetalen(me), kies = !!meerZaken(me).length && !openZaak(me), k = huidigKwartaal(me, nu), btw = kies ? null : btwOverzicht(me, k.jaar, k.kwartaal), laat = f.filter((x) => x.vervalt < nu), euro = b.filter((x) => x.valuta === "EUR"), rijen = openRijen(me);
    return { ontvangen: { aantal: f.length, bedrag: f.reduce((n, x) => n + x.open, 0), laat: laat.length }, betalen: { aantal: b.length, bedrag: euro.reduce((n, x) => n + x.incl, 0), laat: b.filter((x) => x.vervalt && x.vervalt < nu).length },
      ...(btw ? { btw: { jaar: k.jaar, kwartaal: k.kwartaal, saldo: btw.saldo, voor: btw.voor, kor: bedrijfVan(me).kor, gedaan: !!btw.gedaan }, bank: { open: rijen.length, laatst: laatsteDag(me) } } : { btw: null, bank: null }) };
  });
  app.get("/api/geld/betalen", async (req) => ({ items: teBetalen(uid(req)).map(({ gelezen, ...r }) => ({ ...r, qr: !!betaalCode({ ...r, gelezen }), anderIban: !!(JSON.parse(gelezen) as { anderIban?: boolean }).anderIban })) }));
  app.get<{ Params: { id: string } }>("/api/geld/betalen/:id/qr.svg", async (req, reply) => {
    const r = teBetalen(uid(req)).find((x) => x.id === req.params.id), code = r && betaalCode(r); if (!code) throw fail(404, "Voor deze factuur is er geen QR-code");
    return reply.type("image/svg+xml").header("Cache-Control", "private, no-store").send(await qrcode.toString(code, { type: "svg", errorCorrectionLevel: "M", margin: 2 }));
  });

  app.get<{ Querystring: { jaar?: number; kwartaal?: number; vandaag?: string } }>("/api/geld/btw", { schema: { querystring: object({ jaar, kwartaal, vandaag: dag }) } }, async (req) => {
    const me = uid(req), q = req.query, k = q.jaar && q.kwartaal ? { jaar: q.jaar, kwartaal: q.kwartaal } : huidigKwartaal(me, q.vandaag ?? vandaag()); return btwOverzicht(me, k.jaar, k.kwartaal);
  });
  app.put<{ Body: { jaar: number; kwartaal: number; gedaan: boolean; vandaag: string } }>("/api/geld/btw", { schema: { body: object({ jaar, kwartaal, gedaan: { type: "boolean" }, vandaag: dag }, ["jaar", "kwartaal", "gedaan", "vandaag"]) } }, async (req) => {
    const me = uid(req), b = req.body; parseDay(b.vandaag);
    zetAangifte(me, b.jaar, b.kwartaal, b.gedaan ? { dag: b.vandaag, saldo: btwOverzicht(me, b.jaar, b.kwartaal).saldo } : null);
    return btwOverzicht(me, b.jaar, b.kwartaal);
  });

  // ───────── Bank ─────────
  /** Een rekening is van één bedrijf: wie het eerst een afschrift inleest. */
  const vanBedrijf = (me: number, rekeningen: Set<string>) => {
    const nu = openZaak(me); if (!nu) return;
    for (const r of rekeningen) {
      const van = zaakVan(me, "bank", r)!, er = db.prepare("SELECT 1 FROM bank_regels WHERE user_id = ? AND rekening = ? LIMIT 1").get(me, r);
      if (er && van.id !== nu.id) throw fail(409, `Deze rekening hoort bij ${van.naam}. Open eerst dat bedrijf.`); zetZaak(me, "bank", r);
    }
  };
  const lijst = (me: number) => {
    const rijen = openRijen(me), v = metVoorstel(me, rijen);
    return { items: rijen.map(({ id, dag, bedrag, naam, tekst, iban }) => ({ id, dag, bedrag, naam, tekst, iban, voorstel: v.get(id) ?? null })), klaar: db.prepare(`SELECT COUNT(*) FROM bank_regels WHERE user_id = ? AND status = 'klaar'${hier(me, "bank", "rekening")}`).pluck().get(me) as number, laatst: laatsteDag(me) };
  };
  app.get("/api/bank", async (req) => lijst(uid(req)));
  app.post<{ Body: Buffer }>("/api/bank", { bodyLimit: 20 * 1024 * 1024 }, async (req) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw fail(400, "Kies een bestand");
    const me = uid(req), s = req.body.toString("utf8"), regels = leesAfschrift(s.includes("\ufffd") ? req.body.toString("latin1") : s);
    if (!regels.length) throw fail(400, "Hier staan geen betalingen in die ik kan lezen. Download bij je bank een afschrift als CAMT.053 of MT940.");
    const zet = db.prepare("INSERT OR IGNORE INTO bank_regels (id,user_id,rekening,dag,bedrag,naam,iban,tekst,gemaakt) VALUES (?,?,?,?,?,?,?,?,?)"), nu = Date.now(); let nieuw = 0;
    db.transaction(() => { vanBedrijf(me, new Set(regels.map((r) => r.rekening))); for (const r of regels) nieuw += zet.run(r.id, me, r.rekening, r.dag, r.bedrag, r.naam, r.iban, r.tekst, nu).changes; })();
    return { gelezen: regels.length, nieuw, ...lijst(me) };
  });
  /** Zet de betalingen bij de facturen die wij voorstelden. */
  app.post<{ Body: { ids: string[] } }>("/api/bank/goed", { schema: { body: object({ ids: list(nr, 5000) }, ["ids"]) } }, async (req) => {
    const me = uid(req), rijen = openRijen(me), v = metVoorstel(me, rijen), wil = new Set(req.body.ids); let gezet = 0;
    db.transaction(() => { for (const r of rijen) { const x = v.get(r.id); if (x && wil.has(r.id)) { vink(me, r, x.doelen); gezet++; } } })();
    return { gezet, ...lijst(me) };
  });
  /** Zelf kiezen bij welke factuur hij hoort. */
  app.get<{ Params: { id: string } }>("/api/bank/:id/keuzes", async (req) => { const me = uid(req), r = bankRij(me, req.params.id); return { items: kandidaten(me).filter((k) => Math.sign(k.bedrag) === Math.sign(r.bedrag)).sort((a, b) => Math.abs(a.bedrag - r.bedrag) - Math.abs(b.bedrag - r.bedrag)).slice(0, 100).map(doelVan) }; });
  app.post<{ Params: { id: string }; Body: { wat: "factuur" | "inkoop"; id: string } }>("/api/bank/:id/bij", { schema: { body: object({ wat: { enum: ["factuur", "inkoop"] }, id: string(40) }, ["wat", "id"]) } }, async (req) => {
    const me = uid(req), r = bankRij(me, req.params.id); if (r.status !== "open") throw fail(409, "Deze betaling is al verwerkt"); if ((req.body.wat === "factuur") !== r.bedrag > 0) throw fail(400, "Deze betaling gaat de andere kant op");
    db.transaction(() => vink(me, r, [{ ...req.body, bedrag: r.bedrag }]))(); return lijst(me);
  });
  /** Hoort niet bij een factuur, zoals een privébetaling. */
  app.post<{ Body: { ids: string[] } }>("/api/bank/over", { schema: { body: object({ ids: list(nr, 5000) }, ["ids"]) } }, async (req) => {
    const me = uid(req); db.transaction(() => { for (const id of req.body.ids) db.prepare("UPDATE bank_regels SET status = 'over' WHERE user_id = ? AND id = ? AND status = 'open'").run(me, id); })(); return lijst(me);
  });
  app.post<{ Body: { ids: string[] } }>("/api/bank/terug", { schema: { body: object({ ids: list(nr, 5000) }, ["ids"]) } }, async (req) => {
    const me = uid(req);
    db.transaction(() => { for (const id of req.body.ids) {
      const r = bankRij(me, id);
      for (const d of JSON.parse(r.doel) as { wat: string; id: string; betaling?: string }[]) if (d.betaling) db.prepare("DELETE FROM factuur_betalingen WHERE id = ? AND user_id = ?").run(d.betaling, me); else db.prepare("UPDATE inkoop SET betaald = NULL WHERE id = ? AND user_id = ? AND betaald = ?").run(d.id, me, r.dag);
      db.prepare("UPDATE bank_regels SET status = 'open', doel = '[]' WHERE user_id = ? AND id = ?").run(me, id);
    } })();
    return lijst(me);
  });
}
