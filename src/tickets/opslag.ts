/** Een ticket maken en veranderen. Alles wat er verandert komt als stap in het verloop, en wie het aangaat krijgt bericht. */
import { db } from "../db.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { beslissers, magBeslissen, mensen } from "../team/mensen.js";
import { OWNER_ID } from "../users.js";
import { behandelaars, behandelt, BUITEN, DEEL, fout, isOpen, keuze, loket, naam, OPEN, rij, zitAchter, type Loket, type Soort, type Stand, type Ticket } from "./basis.js";
import { minutenVan, plusWerk, regels, voorrangVan, werkMinuten } from "./tijden.js";

registreerSoort({ id: "team.ticketnieuw", onderdeel: "team", deel: DEEL, naam: "Nieuw ticket", uitleg: "Voor wie achter een loket zit.", direct: true });
registreerSoort({ id: "team.ticketmij", onderdeel: "team", deel: DEEL, naam: "Iemand geeft jou een ticket", uitleg: "Als een collega het aan jou geeft.", direct: true });
registreerSoort({ id: "team.ticket", onderdeel: "team", deel: DEEL, naam: "Antwoord op een ticket", uitleg: "Een antwoord of oplossing bij iets wat je meldde, oplost of volgt.", direct: true });
registreerSoort({ id: "team.ticketakkoord", onderdeel: "team", deel: DEEL, naam: "Een ticket wacht op jouw akkoord", uitleg: "Als jij moet zeggen of het mag.", direct: true });
registreerSoort({ id: "team.tickettijd", onderdeel: "team", deel: DEEL, naam: "Een ticket is te laat", uitleg: "De afgesproken tijd is voorbij en het is nog niet opgelost.", standaard: { belang: "stil" }, direct: true });
registreerSoort({ id: "team.dienst", onderdeel: "team", deel: DEEL, naam: "Je storingsdienst verandert", uitleg: "Een ander neemt een beurt van je over, of je krijgt er een bij.", standaard: { telefoon: false, computer: false }, direct: true });
registreerSoort({ id: "team.ticketcloud", onderdeel: "team", deel: DEEL, naam: "Je cloud maakt zelf een ticket", uitleg: "Als er iets stuk is aan je servers. Alleen in de lijst, tenzij je het aanzet.", standaard: { belang: "stil", telefoon: false, computer: false }, direct: true });

export interface Ding { soort: string; id: string }
export interface Nieuw { titel: string; tekst?: string; loket?: number; soort?: Soort; keuze?: number | null; gevolg?: number; haast?: number; antwoorden?: string[]; dingen?: Ding[]; voor?: number; wie?: number | null; hoort_bij?: number | null }
type Bron = { bron: "" | "mail" | "cloud" | "regel" | "probleem" | "api" | "link" | "klant"; sleutel?: string; /** Van iemand zonder account (buiten.ts). `stil`: het lijkt op spam, dus niemand krijgt bericht. */ buiten?: { naam: string; stil?: boolean } };
const schoon = (s: string, max: number) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, " ").trim().slice(0, max), regel = (s: string, max: number) => schoon(s.replace(/\s+/g, " "), max);
const bij = (t: Pick<Ticket, "id">) => `deel/${DEEL}/${t.id}`;
/** Een melding aan meer mensen, nooit aan wie het zelf deed. */
const bericht = (aan: (number | null)[], ik: number, soort: string, t: Ticket, titel: string, sleutel: string) => { for (const id of new Set(aan)) if (id && id !== ik) meld(id, `team.${soort}`, { titel, tekst: t.titel, link: bij(t), sleutel: `ticket:${t.id}:${sleutel}` }); };
const volgers = (id: number, rol = "volgt") => db.prepare("SELECT user_id FROM ticket_mensen WHERE ticket_id = ? AND rol = ?").pluck().all(id, rol) as number[];

/** Na alles wat er met een ticket gebeurt. Hier kijken post.ts (moet er iets naar een klant?) en dienst.ts (moet er iemand opgeroepen worden?) mee. */
export const naRegel: ((id: number) => void)[] = [];
/** De naam bij een bericht. Wie geen account heeft staat bij het ticket zelf. */
const heet = (ik: number, id: number) => (ik === BUITEN ? (db.prepare("SELECT naam FROM ticket_buiten WHERE ticket_id = ?").pluck().get(id) as string | undefined) ?? "" : naam(ik));
/** Is dit wie het meldde? */
const melder = (ik: number, t: Ticket) => ik === BUITEN || t.melder === ik;

export function schrijfRegel(id: number, soort: "antwoord" | "notitie" | "stap", wie: number | null, tekst: string, gegevens: object = {}, nu = Date.now()) {
  if (wie === BUITEN) { wie = null; gegevens = { ...gegevens, buiten: 1 }; }
  const r = Number(db.prepare("INSERT INTO ticket_regels (ticket_id, soort, wie, tekst, gegevens, tijd) VALUES (?,?,?,?,?,?)").run(id, soort, wie, tekst, JSON.stringify(gegevens), nu).lastInsertRowid);
  db.prepare("UPDATE tickets SET gewijzigd = ? WHERE id = ?").run(nu, id); for (const f of naRegel) f(id); return r;
}
/** Wat er veranderde: `veld` met wat het was en wat het werd. De webapp maakt er een zin van, in ieders eigen taal. */
const stap = (t: Ticket, ik: number, veld: string, van: unknown, naar: unknown, nu: number, meer: object = {}) => schrijfRegel(t.id, "stap", ik, "", { veld, van, naar, ...meer }, nu);

// ───────── De klok ─────────
const altijd = (t: Ticket) => t.voorrang === 1 && regels().dagEnNacht;
/** De tijd staat stil als het op de melder of op akkoord wacht, en als het klaar is. */
const stil = (t: Ticket) => t.stand === "wacht" || t.akkoord === "gevraagd" || !isOpen(t.stand);
/** Rekent de afgesproken tijden opnieuw uit na elke verandering. */
export function zetKlok(t: Ticket, nu: number) {
  const r = regels(), rond = altijd(t);
  if (stil(t)) { t.wacht_sinds ??= nu; t.klaar_voor = t.reageer_voor = null; return; }
  if (t.wacht_sinds !== null) { t.gewacht += werkMinuten(t.wacht_sinds, nu, r, rond); t.wacht_sinds = null; }
  const over = (lijst: typeof r.klaar) => { const m = minutenVan(lijst[t.voorrang - 1] ?? null, r); return m === null ? null : plusWerk(t.gemaakt, m + t.gewacht, r, rond); };
  t.klaar_voor = over(r.klaar); t.reageer_voor = t.gereageerd === null ? over(r.reageer) : null;
  if (t.klaar_voor === null || t.klaar_voor > nu) t.gewaarschuwd = 0;
}
/** Legt vast of het op tijd was, met de regels van nu. */
function gehaald(t: Ticket, nu: number, lijst: "reageer" | "klaar") {
  const r = regels(), m = minutenVan(r[lijst][t.voorrang - 1] ?? null, r), duur = Math.max(0, werkMinuten(t.gemaakt, t.wacht_sinds ?? nu, r, altijd(t)) - t.gewacht);
  return { duur, opTijd: m === null ? null : Number(duur <= m) };
}
function gereageerd(t: Ticket, nu: number) { if (t.gereageerd !== null) return; const g = gehaald(t, nu, "reageer"); t.gereageerd = nu; t.reactie_op_tijd = g.opTijd; t.reageer_voor = null; }

const VELD = ["loket", "soort", "stand", "titel", "tekst", "keuze", "melder", "door", "wie", "gevolg", "haast", "voorrang", "hoort_bij", "gewijzigd", "gereageerd", "opgelost", "gesloten", "heropend", "reageer_voor", "klaar_voor", "wacht_sinds", "gewacht", "gewaarschuwd",
  "reactie_op_tijd", "op_tijd", "duur", "oplossing", "cijfer", "akkoord", "akkoord_door", "akkoord_op", "akkoord_reden", "plan_van", "plan_tot", "risico", "terugweg"] as const;
export const opslaan = (t: Ticket) => db.prepare(`UPDATE tickets SET ${VELD.map((v) => `${v} = ?`).join(", ")} WHERE id = ?`).run(...VELD.map((v) => t[v]), t.id);

// ───────── Maken ─────────
export function maakTicket(ik: number, n: Nieuw, b: Bron = { bron: "" }, nu = Date.now()): Ticket {
  const k = keuze(n.keuze ?? null), l = n.loket !== undefined ? loket(n.loket) : k ? loket(k.loket) : (db.prepare("SELECT * FROM ticket_loketten WHERE weg = 0 ORDER BY volgorde, id LIMIT 1").get() as Loket | undefined);
  if (!l || l.weg) throw fout(400, "Dit loket is er niet meer. Kies een ander.");
  const titel = regel(n.titel, 200); if (!titel) throw fout(400, "Schrijf in een paar woorden waar het over gaat");
  const zelf = ik === 0 || (ik !== BUITEN && zitAchter(ik, l)), melder = b.buiten ? null : n.voor !== undefined && n.voor !== ik ? n.voor : ik, door = melder === ik || ik === BUITEN ? null : ik;
  if (melder !== ik && ik !== BUITEN && (!zelf || (melder !== null && !mensen().some((m) => m.id === melder)))) throw fout(403, "Voor een ander melden kan wie achter het loket zit");
  const vragen = (k?.vragen ?? []).map((v, i) => [v, schoon(n.antwoorden?.[i] ?? "", 2000)] as const).filter(([, a]) => a), tekst = [schoon(n.tekst ?? "", 20_000), ...vragen.map(([v, a]) => `${v}\n${a}`)].filter(Boolean).join("\n\n");
  const gevolg = n.gevolg ?? k?.gevolg ?? 3, haast = n.haast ?? k?.haast ?? 2, soort = zelf ? n.soort ?? k?.soort ?? "vraag" : k?.soort ?? (n.soort === "storing" ? "storing" : "vraag");
  return db.transaction(() => {
    const id = Number(db.prepare("INSERT INTO tickets (loket, soort, stand, titel, tekst, keuze, melder, door, gevolg, haast, voorrang, gemaakt, gewijzigd, bron, sleutel) VALUES (?,?,'nieuw',?,?,?,?,?,?,?,?,?,?,?,?)")
      .run(l.id, soort, titel, tekst, k?.id ?? null, melder, door, gevolg, haast, voorrangVan(gevolg, haast), nu, nu, b.bron, b.sleutel ?? null).lastInsertRowid), t = rij(id)!;
    (k?.stappen ?? []).forEach((s, i) => db.prepare("INSERT INTO ticket_stappen (ticket_id, tekst, volgorde) VALUES (?,?,?)").run(id, s, i));
    for (const d of n.dingen ?? []) db.prepare("INSERT OR IGNORE INTO ticket_dingen (ticket_id, soort, ding) VALUES (?,?,?)").run(id, d.soort, d.id);
    if (zelf && n.hoort_bij) t.hoort_bij = hoortBij(t, n.hoort_bij);
    if (zelf && n.wie != null) { if (!behandelaars(l).includes(n.wie)) throw fout(400, "Kies iemand die achter dit loket zit"); t.wie = n.wie; if (n.wie === ik) { t.stand = "bezig"; gereageerd(t, nu); } }
    zetKlok(t, nu); opslaan(t);
    // Wie erover gaat hoeft zijn eigen vraag niet goed te keuren.
    const wie = k?.akkoord === "eigenaar" ? [OWNER_ID] : k?.akkoord === "leiding" ? (melder === null ? [OWNER_ID] : beslissers(melder)) : [];
    if (wie.length && !wie.includes(melder ?? ik) && !(k?.akkoord === "leiding" && melder !== null && magBeslissen(ik, melder) && ik !== melder)) vraagAkkoord(t, 0, wie, nu);
    const aan = behandelaars(l);
    if (b.bron === "cloud") bericht(aan, ik, "ticketcloud", t, `Ticket ${id} van je cloud`, "nieuw");
    else if (!b.buiten?.stil) { const van = b.buiten?.naam || (melder ? naam(melder) : ""); bericht(t.wie ? [] : aan, ik, "ticketnieuw", t, van ? `Nieuw ticket van ${van}` : `Nieuw ticket ${id}`, "nieuw"); if (t.wie) bericht([t.wie], ik, "ticketmij", t, `${naam(ik)} geeft jou ticket ${id}`, `wie:${t.wie}:${nu}`); }
    if (door !== null) bericht([melder], ik, "ticket", t, `${naam(ik)} maakte ticket ${id} voor jou`, "voor");
    for (const f of naRegel) f(id);
    return rij(id)!;
  })();
}
/** Hangt een ticket onder een ander. Nooit in een kring, en hooguit één laag diep: wat er al onder hing, verhuist mee. */
function hoortBij(t: Ticket, bij_: number | null): number | null {
  if (bij_ === null) return null; const o = rij(bij_);
  if (!o || o.id === t.id) throw fout(400, "Dit ticket is er niet"); const top = o.hoort_bij ?? o.id; if (top === t.id) throw fout(400, "Dat ticket hoort al bij dit ticket");
  db.prepare("UPDATE tickets SET hoort_bij = ? WHERE hoort_bij = ?").run(top, t.id); return top;
}

// ───────── Veranderen ─────────
export type Wijzig = Partial<Pick<Ticket, "titel" | "soort" | "loket" | "wie" | "gevolg" | "haast" | "voorrang" | "stand" | "hoort_bij" | "plan_van" | "plan_tot" | "risico" | "terugweg">> & { oplossing?: string; /** Ook alles oplossen wat eronder hangt. */ ook?: boolean };
export function wijzig(ik: number, id: number, w: Wijzig, nu = Date.now(), oud?: Ticket): Ticket {
  const t = rij(id)!, was = oud ?? { ...t };
  return db.transaction(() => {
    if (w.titel !== undefined) { const n = regel(w.titel, 200); if (!n) throw fout(400, "Schrijf in een paar woorden waar het over gaat"); t.titel = n; }
    if (w.soort) t.soort = w.soort;
    if (w.loket !== undefined && w.loket !== t.loket) { const l = loket(w.loket); if (!l || l.weg) throw fout(400, "Dit loket is er niet meer. Kies een ander."); t.loket = l.id; if (t.wie !== null && !behandelaars(l).includes(t.wie) && w.wie === undefined) { t.wie = null; if (t.stand === "bezig") t.stand = "nieuw"; } }
    if (w.gevolg !== undefined) t.gevolg = w.gevolg; if (w.haast !== undefined) t.haast = w.haast;
    if (w.voorrang !== undefined) t.voorrang = w.voorrang; else if (w.gevolg !== undefined || w.haast !== undefined) t.voorrang = voorrangVan(t.gevolg, t.haast);
    if (w.wie !== undefined && w.wie !== t.wie) {
      if (w.wie !== null && !behandelaars(loket(t.loket)!).includes(w.wie)) throw fout(400, "Kies iemand die achter dit loket zit");
      t.wie = w.wie; if (t.wie !== null && t.stand === "nieuw" && !w.stand) t.stand = "bezig"; if (t.wie === null && t.stand === "bezig" && !w.stand) t.stand = "nieuw";
      if (t.wie === ik) gereageerd(t, nu);
    }
    if (w.hoort_bij !== undefined) t.hoort_bij = hoortBij(t, w.hoort_bij);
    for (const v of ["plan_van", "plan_tot", "risico"] as const) if (w[v] !== undefined) t[v] = w[v]!; if (w.terugweg !== undefined) t.terugweg = schoon(w.terugweg, 5000);
    if (t.plan_van !== null && t.plan_tot !== null && t.plan_tot <= t.plan_van) throw fout(400, "Het einde ligt voor het begin");
    if (w.stand && w.stand !== t.stand) zetStand(t, w.stand, w.oplossing, nu, ik);
    if (["loket", "voorrang"].some((v) => t[v as "loket"] !== was[v as "loket"]) || t.stand !== was.stand) zetKlok(t, nu);
    opslaan(t);
    for (const v of ["titel", "soort", "loket", "voorrang", "wie", "hoort_bij", "plan_van"] as const) if (t[v] !== was[v]) stap(t, ik, v, was[v], t[v], nu);
    if (t.stand !== was.stand && !(t.wie !== was.wie && ((was.stand === "nieuw" && t.stand === "bezig") || (was.stand === "bezig" && t.stand === "nieuw")))) stap(t, ik, "stand", was.stand, t.stand, nu, t.stand === "opgelost" ? { oplossing: t.oplossing } : {});
    if (t.loket !== was.loket && isOpen(t.stand)) bericht(behandelaars(loket(t.loket)!), ik, "ticketnieuw", t, `Ticket ${t.id} staat nu bij jullie loket`, `loket:${t.loket}:${nu}`);
    if (t.wie !== was.wie && t.wie) bericht([t.wie], ik, "ticketmij", t, `${naam(ik)} geeft jou ticket ${t.id}`, `wie:${t.wie}:${nu}`);
    if (t.stand === "opgelost" && was.stand !== "opgelost") {
      bericht([t.melder, ...volgers(t.id)], ik, "ticket", t, `Ticket ${t.id} is opgelost`, `opgelost:${nu}`);
      if (w.ook) for (const k of db.prepare(`SELECT id FROM tickets WHERE hoort_bij = ? AND stand IN ${OPEN}`).pluck().all(t.id) as number[]) wijzig(ik, k, { stand: "opgelost", oplossing: t.oplossing }, nu);
    }
    return rij(id)!;
  })();
}
function zetStand(t: Ticket, naar: Stand, oplossing: string | undefined, nu: number, ik: number) {
  const was = t.stand;
  if (naar === "opgelost" || (naar === "dicht" && isOpen(was))) {
    if (t.akkoord === "gevraagd" && naar === "opgelost") throw fout(409, "Dit wacht nog op akkoord. Vraag het na, of trek de vraag om akkoord in.");
    const tekst = schoon(oplossing ?? "", 20_000); if (!tekst && naar === "opgelost") throw fout(400, "Schrijf kort op wat de oplossing was");
    if (tekst) t.oplossing = tekst; if (naar === "opgelost" && ik !== t.melder) gereageerd(t, nu);
    const g = gehaald(t, nu, "klaar"); t.duur = g.duur; t.op_tijd = naar === "opgelost" ? g.opTijd : null; t.opgelost = nu;
  }
  if (naar === "dicht") t.gesloten = nu;
  if (isOpen(naar)) { if (!isOpen(was)) { t.opgelost = t.gesloten = t.op_tijd = t.duur = t.cijfer = null; t.heropend++; } if (naar !== "nieuw") gereageerd(t, nu); }
  t.stand = naar;
}

// ───────── Praten ─────────
/** Een antwoord ziet iedereen bij dit ticket; een notitie alleen wie het oplost. Geeft het nummer van de regel. */
export function zegIets(ik: number, id: number, tekst: string, intern: boolean, nu = Date.now(), leegMag = false, gegevens: object = {}): number {
  const t = rij(id)!, helpt = behandelt(ik, t), s = schoon(tekst, 20_000); if (!s && !leegMag) throw fout(400, "Schrijf eerst iets");
  if (t.stand === "dicht" && !helpt) throw fout(409, "Dit ticket is dicht. Zet het weer open, of maak een nieuw ticket.");
  if (intern && !helpt) throw fout(403, "Een notitie kan alleen wie achter het loket zit");
  return db.transaction(() => {
    const r = schrijfRegel(id, intern ? "notitie" : "antwoord", ik, s, gegevens, nu), was = t.stand;
    if (!intern) {
      if (helpt && t.melder !== ik) gereageerd(t, nu);
      // De melder antwoordt: dan is het weer aan het loket.
      if (melder(ik, t) && was === "wacht") { t.stand = t.wie ? "bezig" : "nieuw"; stap(t, ik, "stand", was, t.stand, nu); }
      zetKlok(t, nu);
    }
    t.gewijzigd = nu; opslaan(t);
    const achterLoket = t.wie ? [t.wie] : behandelaars(loket(t.loket)!), wie = intern ? achterLoket : [...achterLoket, t.melder, ...volgers(id)];
    bericht(wie, ik, "ticket", t, `${heet(ik, id)} schreef bij ticket ${id}`, `regel:${r}`); return r;
  })();
}

// ───────── Akkoord ─────────
export function vraagAkkoord(t: Ticket, ik: number, wie: number[], nu = Date.now()) {
  db.prepare("UPDATE ticket_mensen SET rol = 'volgt' WHERE ticket_id = ? AND rol = 'akkoord'").run(t.id);
  for (const id of wie) db.prepare("INSERT INTO ticket_mensen (ticket_id, user_id, rol) VALUES (?,?,'akkoord') ON CONFLICT(ticket_id, user_id) DO UPDATE SET rol = 'akkoord'").run(t.id, id);
  Object.assign(t, { akkoord: "gevraagd", akkoord_door: null, akkoord_op: null, akkoord_reden: "" }); zetKlok(t, nu); opslaan(t); stap(t, ik, "akkoord", "", "gevraagd", nu, { wie });
  bericht(wie, ik, "ticketakkoord", t, `Ticket ${t.id} wacht op jouw akkoord`, `akkoord:${nu}`);
}
export const aanMij = (ik: number, t: Ticket) => t.akkoord === "gevraagd" && isOpen(t.stand) && volgers(t.id, "akkoord").includes(ik);
export const beslistOver = (id: number) => volgers(id, "akkoord");
export function geefAkkoord(ik: number, id: number, goed: boolean, reden: string, nu = Date.now()) {
  const t = rij(id)!; if (!aanMij(ik, t)) throw fout(409, "Hier is al over beslist"); const r = schoon(reden, 1000); if (!goed && !r) throw fout(400, "Schrijf erbij waarom niet");
  db.transaction(() => {
    Object.assign(t, { akkoord: goed ? "goed" : "nee", akkoord_door: ik, akkoord_op: nu, akkoord_reden: r }); if (!goed) zetStand(t, "dicht", r, nu, ik);
    zetKlok(t, nu); opslaan(t); stap(t, ik, "akkoord", "gevraagd", t.akkoord, nu, { reden: r });
    bericht([t.melder], ik, "ticket", t, goed ? `Ticket ${id} mag doorgaan` : `Ticket ${id} gaat niet door`, `akkoord:${nu}`);
    if (goed) bericht(t.wie ? [t.wie] : behandelaars(loket(t.loket)!), ik, "ticket", t, `Er is akkoord voor ticket ${id}`, `akkoord:${nu}`);
  })();
}
export function trekAkkoordIn(t: Ticket, ik: number, nu = Date.now()) { if (t.akkoord !== "gevraagd") return; t.akkoord = ""; db.prepare("UPDATE ticket_mensen SET rol = 'volgt' WHERE ticket_id = ? AND rol = 'akkoord'").run(t.id); zetKlok(t, nu); opslaan(t); stap(t, ik, "akkoord", "gevraagd", "", nu); }

// ───────── Wat de melder kan ─────────
export function melderZegt(ik: number, id: number, doe: "klaar" | "open" | "goed" | "beter", tekst = "", nu = Date.now(), gegevens: object = {}) {
  const t = rij(id)!; if (!melder(ik, t) && t.door !== ik) throw fout(403, "Dit kan alleen wie het meldde");
  db.transaction(() => {
    if (doe === "goed" || doe === "beter") { if (isOpen(t.stand)) throw fout(409, "Dit ticket is nog niet opgelost"); t.cijfer = Number(doe === "goed"); opslaan(t); return; }
    const was = t.stand; if (doe === "klaar") { if (was === "dicht") return; const zelf = isOpen(was); zetStand(t, "dicht", undefined, nu, ik); zetKlok(t, nu); opslaan(t); stap(t, ik, "stand", was, "dicht", nu, { zelf }); if (zelf) bericht(t.wie ? [t.wie] : [], ik, "ticket", t, `${heet(ik, id)} heeft ticket ${id} niet meer nodig`, `dicht:${nu}`); return; }
    if (isOpen(was)) return; if (!tekst.trim()) throw fout(400, "Schrijf kort op wat er nog niet goed is");
    zetStand(t, t.wie ? "bezig" : "nieuw", undefined, nu, ik); zetKlok(t, nu); opslaan(t); stap(t, ik, "stand", was, t.stand, nu, { heropend: true }); schrijfRegel(id, "antwoord", ik, schoon(tekst, 20_000), gegevens, nu);
    bericht(t.wie ? [t.wie] : behandelaars(loket(t.loket)!), ik, "ticket", t, `${heet(ik, id)} zet ticket ${id} weer open`, `open:${nu}`);
  })();
}
