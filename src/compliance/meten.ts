/**
 * Wat je cloud zelf kan nagaan, per onderwerp. Eerst meten (`meet`), dan een oordeel (`feitenVan`): zo is het oordeel te testen zonder een hele cloud.
 * Alleen wat we echt weten; is iets niet te meten, dan staat dat er.
 */
import { cloudGeldt, geldt } from "../beleid/index.js";
import { linksOn } from "../bestanden/linksaan.js";
import { bewaarFeiten } from "../bewaartermijn/stand.js";
import { logboekDagen } from "../bewaren.js";
import { hostLevel, HOST_LEVEL } from "../cluster/hostlevel.js";
import { clusterService } from "../cluster/routes.js";
import { nodeInfos } from "../cluster/updates.js";
import type { Doel } from "../cluster/backupdoelen.js";
import { db } from "../db.js";
import { previousHealth, type Status } from "../health.js";
import { lekStand } from "../lekken/tellen.js";
import { zonderFilter } from "../mail/spam/stand.js";
import { metClamav } from "../virus/bij.js";
import { keuze as virusKeuze } from "../virus/stand.js";
import { mailStreng } from "../mail/streng.js";
import { inEenKeer } from "../momentopname.js";
import { noodhulp } from "../noodhulp/stand.js";
import { heeftTweedeStap } from "../security/eisen.js";
import { vergeten, vergetenSinds } from "../toestellen/vergeten.js";
import { listUsers, OWNER_ID } from "../users.js";
import { VERSION } from "../version.js";
import { doelenNu, type Stand } from "../zekerheid/backupdoelen.js";
import { blijftWerken, gevolgenVan, metGegevens, type Oordeel } from "../zekerheid/plekken.js";
import { plekkenVan } from "../zekerheid/routes.js";
import { schijfVan, type Schijf } from "../zekerheid/versleuteling.js";
import { leden, samenAan, samenKeuze } from "./akkoord.js";
import { DAG, type Feit } from "./basis.js";
import { LESSEN } from "./lessen.js";

export interface Meting {
  mensen: number; zonderStap: number; eigenaarStap: boolean; eis: boolean; ingelogd: number; stil: number; gasten: number; noodhulp: boolean;
  toestellenOud: number; /** Hoeveel daarvan de eigenaar zelf kan afsluiten, en wie het zelf moet doen. */ toestellenMag: number; toestellenAnderen: string[]; linksAan: boolean; links: number; linkDagen: number; prullenbak: number; chat: number; logDagen: number; logRegels: number;
  /** null = nog niet alle servers kennen bewaartermijnen. */
  bewaar: ReturnType<typeof bewaarFeiten>;
  /** Vragen of tegenhouden voor er iets gevoeligs weggaat, en het label Vertrouwelijk (src/lekken). `gevraagd` en `tegen` tellen over het laatste jaar. */
  lekken: { gevoelig: string; gevraagd: number; tegen: number; label: number; link: string; gezien: boolean };
  /** Veilig werken (samen.ts): wie akkoord ging, wie de lessen deed, en wie allebei. */
  samen: { aan: boolean; lessen: boolean; mensen: number; gelezen: number; geleerd: number; klaar: number };
  gezond: Record<string, Status>; niveau: number | null; spamfilter: number; virus: "vol" | "licht" | "uit"; mailStreng: boolean; versie: string;
  /** null = één losse server, zonder back-ups die je cloud zelf maakt. */
  cluster: { schijven: Schijf[]; doelen: Partial<Record<Doel, Stand>>; plekken: number; werkt: Oordeel } | null;
}

export const meet = (nu = Date.now()): Meting => inEenKeer(() => {
  const tel = (sql: string, ...p: unknown[]) => db.prepare(sql).pluck().get(...p) as number, svc = clusterService(), mensen = listUsers().filter((u) => u.status === "active");
  const laatst = new Map(db.prepare("SELECT user_id, MAX(last_used) FROM auth_sessions GROUP BY user_id").raw().all() as [number, number][]);
  const oud = vergeten(OWNER_ID, vergetenSinds(nu)), eis = geldt("tweede-stap", OWNER_ID), infos = svc?.db ? nodeInfos(svc) : {}, plekken = svc?.db ? plekkenVan(svc, nu) : [], nodes = svc?.db ? svc.nodes("status = 'ready'") : [];
  return {
    mensen: mensen.length, zonderStap: mensen.filter((u) => !heeftTweedeStap(u.id)).length, eigenaarStap: heeftTweedeStap(OWNER_ID), eis: eis.stand === "verplicht" && eis.waarde === true, ingelogd: geldt("ingelogd-blijven", OWNER_ID).waarde as number,
    stil: mensen.filter((u) => (laatst.get(u.id) ?? 0) < nu - 90 * DAG).length, gasten: tel("SELECT COUNT(*) FROM gasten g JOIN users u ON u.id = g.user_id AND u.status != 'removed' WHERE (g.tot IS NULL OR g.tot > ?) AND g.user_id NOT IN (SELECT schaduw FROM verbonden_mensen)", nu), noodhulp: !!noodhulp(),
    toestellenOud: oud.mag.length + oud.anderen.length, toestellenMag: oud.mag.length, toestellenAnderen: oud.anderen,
    linksAan: linksOn(), links: tel("SELECT (SELECT COUNT(*) FROM file_links WHERE expires > ?) + (SELECT COUNT(*) FROM album_links WHERE expires > ?) + (SELECT COUNT(*) FROM ontvang_links WHERE expires > ?)", nu, nu, nu), linkDagen: geldt("link-einddatum", OWNER_ID).waarde as number,
    prullenbak: geldt("prullenbak", OWNER_ID).waarde as number, chat: cloudGeldt("chat-bewaren") as number, logDagen: logboekDagen(), logRegels: tel("SELECT COUNT(*) FROM cloud_log WHERE at > ?", nu - 30 * DAG),
    bewaar: bewaarFeiten(), lekken: lekkenNu(nu), samen: samenNu(nu), gezond: previousHealth(), niveau: hostLevel(), spamfilter: zonderFilter(), virus: virusKeuze().hoe === "uit" ? "uit" : metClamav() ? "vol" : "licht", mailStreng: mailStreng(), versie: VERSION(),
    cluster: !svc?.db ? null : {
      schijven: nodes.map((n, i) => ({ p: plekken[i], n })).filter(({ p }) => p.soort !== "getuige").map(({ p, n }) => schijfVan(p.cloud, infos[n.id]?.dicht, infos[n.id]?.slot)),
      doelen: Object.fromEntries(doelenNu(svc, nu).map((d) => [d.id, d.stand])), plekken: metGegevens(plekken).length, werkt: blijftWerken(gevolgenVan(plekken)),
    },
  };
});

function lekkenNu(nu: number): Meting["lekken"] {
  const l = lekStand(), vanaf = new Date(nu - 365 * DAG).toISOString().slice(0, 7), jaar = Object.entries(l.maanden).filter(([m]) => m > vanaf).map(([, m]) => m), som = (wat: "gevraagd" | "tegen") => jaar.reduce((n, m) => n + (m[wat] ?? 0), 0);
  return { gevoelig: l.gevoelig, gevraagd: som("gevraagd"), tegen: som("tegen"), label: l.label.aantal, link: l.label.link, gezien: cloudGeldt("gezien-bijhouden") as boolean };
}
function samenNu(nu: number): Meting["samen"] {
  const l = leden(nu), { lessen } = samenKeuze(), geleerd = (x: (typeof l)[number]) => !lessen || x.lessen.length === LESSEN.length;
  return { aan: samenAan(), lessen, mensen: l.length, gelezen: l.filter((x) => x.afspraken).length, geleerd: l.filter(geleerd).length, klaar: l.filter((x) => x.afspraken && geleerd(x)).length };
}

/** Per doel van de back-uptests: gelukt, of nog niet. */
const DOEL: Record<Doel, [goed: string, let_op: string]> = {
  compleet: ["Alles wat in je cloud staat, staat ook in je back-up.", "Nog niet bewezen: staat alles in je back-up?"],
  heel: ["De bestanden in je back-up zijn nagekeken en heel.", "Nog niet bewezen: zijn alle bestanden in je back-up heel?"],
  terug: ["Terughalen uit de back-up is getest en gelukt.", "Nog niet bewezen: krijg je alles terug uit je back-up?"],
  ramp: ["Ook zonder je eigen servers kwam je cloud terug.", "Nog niet bewezen: komt je cloud terug als al je servers weg zijn?"],
  hack: ["Je back-up is geoefend met een nagespeelde inbraak, en alles kwam terug.", "Nog niet bewezen: komt alles terug als iemand inbreekt en je back-up probeert te vernielen?"],
};
const jaren = (d: number) => (d < 365 ? `Het logboek blijft ${d} dagen.` : d < 730 ? "Het logboek blijft een jaar." : `Het logboek blijft ${Math.round(d / 365)} jaar.`);

export function feitenVan(m: Meting): Record<string, Feit[]> {
  const uit: Record<string, Feit[]> = {}, zet = (id: string, ...f: (Feit | false | null | undefined)[]) => { (uit[id] ??= []).push(...f.filter((x): x is Feit => !!x)); };
  const gezond = (id: string, goed: string, mis: string): Feit | null => { const s = m.gezond[id]; return !s || s === "skip" ? null : s === "ok" ? { stand: "goed", tekst: goed } : { stand: "let", tekst: mis, naar: "gezondheid" }; };

  zet("inloggen", !m.zonderStap ? { stand: "goed", tekst: m.mensen === 1 ? "Je hebt een tweede inlogstap." : "Iedereen heeft een tweede inlogstap." }
    : { stand: "let", tekst: m.mensen === 1 ? "Je hebt nog geen tweede inlogstap." : m.zonderStap === 1 ? "Eén persoon heeft nog geen tweede inlogstap." : `${m.zonderStap} mensen hebben nog geen tweede inlogstap.`, naar: m.mensen === 1 ? "beveiliging" : "iedereen" },
  m.eis ? { stand: "goed", tekst: "De tweede inlogstap is verplicht voor iedereen." } : m.mensen > 1 && { stand: "let", tekst: "De tweede inlogstap is nog niet verplicht.", regel: { id: "tweede-stap", waarde: true, knop: "Verplicht maken" } },
  { stand: "info", tekst: m.ingelogd === 1 ? "Iedereen logt elke dag opnieuw in." : `Na ${m.ingelogd} dagen logt iedereen opnieuw in.` });

  const s = m.samen, nog = s.mensen - s.gelezen, les = s.mensen - s.geleerd;
  zet("mensen", s.aan && (nog ? { stand: "let", lijst: true, tekst: nog === 1 ? "Eén persoon ging nog niet akkoord met de afspraken." : `${nog} mensen gingen nog niet akkoord met de afspraken.` } : { stand: "goed", tekst: "Iedereen ging akkoord met de afspraken." }),
    s.aan && s.lessen && (les ? { stand: "let", lijst: true, tekst: les === 1 ? "Eén persoon deed nog niet alle lessen van dit jaar." : `${les} mensen deden nog niet alle lessen van dit jaar.` } : { stand: "goed", tekst: "Iedereen deed de lessen van dit jaar." }));

  zet("rechten", m.stil ? { stand: "let", tekst: m.stil === 1 ? "Eén account is al 90 dagen niet gebruikt." : `${m.stil} accounts zijn al 90 dagen niet gebruikt.`, naar: "iedereen" } : { stand: "goed", tekst: "Alle accounts zijn in gebruik." },
    m.gasten > 0 && { stand: "info", tekst: m.gasten === 1 ? "Eén gast van buiten kan bij wat met die persoon gedeeld is." : `${m.gasten} gasten van buiten kunnen bij wat met ze gedeeld is.`, naar: "gasten" });

  zet("beheer", m.eigenaarStap ? { stand: "goed", tekst: "Wie de cloud beheert, heeft een tweede inlogstap." } : { stand: "let", tekst: "Wie de cloud beheert, heeft nog geen tweede inlogstap.", naar: "beveiliging" },
    m.noodhulp ? { stand: "goed", tekst: "Iemand anders kan het beheer overnemen als dat nodig is." } : m.mensen > 1 && { stand: "let", tekst: "Er is nog niemand die het beheer kan overnemen.", naar: "noodhulp" });

  zet("toestellen", m.toestellenOud ? { stand: "let", tekst: m.toestellenOud === 1 ? "Eén toestel is al twee maanden niet gebruikt, maar nog wel ingelogd." : `${m.toestellenOud} toestellen zijn al twee maanden niet gebruikt, maar nog wel ingelogd.`, naar: "ieders" } : { stand: "goed", tekst: "Er zijn geen vergeten toestellen." });

  zet("delen", !m.linksAan ? { stand: "goed", tekst: "Delen met een link staat uit." } : { stand: "info", tekst: m.links === 1 ? "Delen met een link staat aan. Er werkt nu één link." : `Delen met een link staat aan. Er werken nu ${m.links} links.`, naar: "toegang" },
    m.linksAan && { stand: "goed", tekst: m.linkDagen === 1 ? "Een nieuwe link werkt hooguit een dag." : `Een nieuwe link werkt hooguit ${m.linkDagen} dagen.` });

  const w = m.lekken;
  zet("delen", w.gevoelig === "niet" ? { stand: "let", tekst: "Je cloud let er niet op of er gevoelige gegevens naar buiten gaan.", regel: { id: "lek-gevoelig", waarde: "vragen", knop: "Eerst laten vragen" } }
    : { stand: "goed", tekst: w.gevoelig === "vragen" ? "Je cloud vraagt het eerst als er vanuit de app gevoelige gegevens naar buiten gaan." : "Je cloud houdt gevoelige gegevens tegen die naar buiten gaan.", naar: "afspraken" },
    w.gevraagd > 0 && { stand: "info", tekst: w.gevraagd === 1 ? "In het laatste jaar vroeg je cloud één keer of iets wel weg mocht." : `In het laatste jaar vroeg je cloud ${w.gevraagd} keer of iets wel weg mocht.` },
    w.tegen > 0 && { stand: "info", tekst: w.tegen === 1 ? "In het laatste jaar hield je cloud één keer iets tegen." : `In het laatste jaar hield je cloud ${w.tegen} keer iets tegen.` },
    w.gezien && { stand: "info", tekst: "Wie iets deelt, ziet wie het opende.", naar: "afspraken" });
  zet("gegevens", w.label ? { stand: "goed", tekst: w.label === 1 ? "Op één bestand of map staat het label Vertrouwelijk." : `Op ${w.label} bestanden en mappen staat het label Vertrouwelijk.` } : { stand: "info", tekst: "Nog geen bestand of map heeft het label Vertrouwelijk. Je zet het erop in Bestanden." },
    { stand: "info", tekst: w.link === "niet" ? "Iets met dat label kan niet met een link naar buiten." : "Een link naar iets met dat label werkt alleen met een wachtwoord.", naar: "afspraken" });

  zet("bewaren", { stand: "info", tekst: `Wat iemand weggooit, blijft nog ${m.prullenbak} dagen in de prullenbak.` }, { stand: "info", tekst: m.chat ? `Berichten in Chat verdwijnen na ${m.chat} dagen.` : "Berichten in Chat blijven staan tot iemand ze weghaalt.", naar: "afspraken" });

  const b = m.bewaar;
  if (b) zet("bewaren", b.termijnen ? { stand: "goed", tekst: b.termijnen === 1 ? "Voor één map of label is gekozen hoe lang het blijft." : `Voor ${b.termijnen} mappen en labels is gekozen hoe lang het blijft.`, naar: "bewaartermijnen" } : { stand: "info", tekst: "Nog voor geen enkele map is gekozen hoe lang het blijft.", naar: "bewaartermijnen" },
    b.wacht > 0 && { stand: "let", tekst: b.wacht === 1 ? "Er ligt een lijst klaar met wat weg mag. Kijk hem na." : `Er liggen ${b.wacht} lijsten klaar met wat weg mag. Kijk ze na.`, naar: "bewaartermijnen" }, b.vastgezet + b.vastDoorTermijn > 0 && { stand: "info", tekst: "Er liggen bestanden vast. Die kan niemand weggooien tot de datum voorbij is.", naar: "bewaartermijnen" },
    m.cluster && (b.inBackups ? { stand: "goed", tekst: `Wat uit de prullenbak is, gaat na ${b.inBackups} dagen ook uit je back-ups.`, naar: "backups" } : { stand: "info", tekst: "Wat uit de prullenbak is, blijft in je back-ups staan. Bij Regels kies je hoe lang.", naar: "afspraken" }));

  const c = m.cluster, open = c?.schijven.filter((s) => s === "nee").length ?? 0, onbekend = c?.schijven.filter((s) => s === "onbekend").length ?? 0;
  zet("versleuteling", gezond("tls", "Het certificaat van je cloud klopt.", "Er is iets met het certificaat van je cloud."),
    c && (open ? { stand: "let", tekst: open === 1 ? "Van één server is de schijf niet versleuteld." : `Van ${open} servers is de schijf niet versleuteld.`, naar: "versleuteling" }
      : onbekend ? { stand: "let", tekst: onbekend === 1 ? "Van één server weten we niet of de schijf versleuteld is." : `Van ${onbekend} servers weten we niet of de schijf versleuteld is.`, naar: "versleuteling" }
        : { stand: "goed", tekst: "De schijven van je servers zijn versleuteld." }),
    { stand: "info", tekst: m.mailStreng ? "Mail naar buiten gaat alleen weg over een versleutelde verbinding." : "Mail naar buiten gaat versleuteld als de ander dat ook kan.", naar: "versleuteling" });

  if (!c) zet("backup", { stand: "let", tekst: "Deze cloud draait op één losse server. Je cloud maakt daar zelf geen back-ups naar een andere plek." });
  else {
    for (const id of Object.keys(DOEL) as Doel[]) {
      const s = c.doelen[id]; if (!s) continue;
      zet("backup", s === "goed" ? { stand: "goed", tekst: DOEL[id][0] } : (id === "ramp" || id === "hack") && s === "nooit" ? { stand: "info", tekst: id === "ramp" ? "Een oefening zonder je eigen servers is nog niet gedaan." : "Een nagespeelde inbraak is nog niet geoefend.", naar: "backuptests" }
        : { stand: "let", tekst: s === "mis" ? "De laatste test van je back-up mislukte." : DOEL[id][1], naar: "backuptests" });
    }
    zet("backup", c.plekken > 1 ? { stand: "goed", tekst: `Je gegevens staan op ${c.plekken} plekken.` } : { stand: "let", tekst: "Je gegevens staan maar op één plek.", naar: "zekerheid" });
  }
  zet("uitval", !c || c.werkt === "zwak" ? { stand: "let", tekst: "Valt je server uit, dan staat je cloud stil tot hij hersteld is.", naar: "zekerheid" }
    : { stand: "goed", tekst: c.werkt === "sterk" ? "Je cloud werkt door, welke stad, welk land of welke aanbieder er ook wegvalt." : "Bij de meeste storingen werkt je cloud door op een andere server." });

  const standen = Object.values(m.gezond), mis = standen.filter((s) => s === "fail").length;
  zet("bewaking", !standen.length ? { stand: "info", tekst: "Je cloud heeft zichzelf nog niet gecontroleerd.", naar: "gezondheid" } : mis ? { stand: "let", tekst: mis === 1 ? "Er staat één probleem open bij Gezondheid." : `Er staan ${mis} problemen open bij Gezondheid.`, naar: "gezondheid" } : { stand: "goed", tekst: "Er staat geen probleem open bij Gezondheid." });
  zet("logboek", { stand: "goed", tekst: jaren(m.logDagen) }, { stand: "info", tekst: m.logRegels === 1 ? "In de laatste 30 dagen kwam er één regel bij." : `In de laatste 30 dagen kwamen er ${m.logRegels} regels bij.` });

  zet("bijwerken", gezond("software", "Je cloud heeft de nieuwste versie.", "Je cloud loopt achter met bijwerken."), gezond("echtheid", "Al je servers draaien een echte versie.", "Je cloud hield een versie tegen die niet echt was."), { stand: "info", tekst: `Nu draait versie ${m.versie}.`, naar: "onderhoud" });
  zet("netwerk", gezond("firewall", "De firewall bij je aanbieder staat aan.", "De firewall bij je aanbieder klopt niet."),
    m.niveau === null ? { stand: "info", tekst: "Deze server heb je zelf ingericht. Voor de beveiliging ervan zorg je dan ook zelf." } : m.niveau >= HOST_LEVEL ? { stand: "goed", tekst: "Niemand kan op afstand inloggen op de server zelf." } : { stand: "let", tekst: "De server heeft nog een oudere inrichting.", naar: "veiligheid" });
  zet("malware", m.virus === "uit" ? { stand: "let", tekst: "De virusscanner staat uit.", naar: "virusscanner" }
    : m.spamfilter ? { stand: "let", tekst: m.spamfilter === 1 ? "Bij één postvak staat het spamfilter uit." : `Bij ${m.spamfilter} postvakken staat het spamfilter uit.`, naar: "spam" }
    : { stand: "goed", tekst: m.virus === "vol" ? "Mail gaat langs een spamfilter, en bijlagen en bestanden langs een virusscanner." : "Mail gaat langs een spamfilter, en bijlagen langs een lichte controle. Die herkent geen gewone virussen." });
  return uit;
}
