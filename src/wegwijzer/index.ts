/**
 * De wegwijzer: elk scherm en elke instelling van de app, om te doorzoeken. Voor de zoekbalk (src/zoeken.ts) en voor de assistent
 * (src/assistent), die er vragen als "waar zet ik meldingen uit?" mee beantwoordt.
 *
 * De lijst komt uit de schermen zelf (lezen.ts), de soorten meldingen uit src/meldingen en losse handelingen uit hulp.ts. Hij wordt
 * bij de eerste zoekvraag gemaakt en blijft in het geheugen. Je zoekt altijd in alle talen tegelijk; je ziet je eigen taal.
 */
import { opKastje } from "../kastje/host.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getSetting } from "../db.js";
import { samenAan } from "../compliance/akkoord.js";
import { GROEPEN, ONDERWERPEN } from "../compliance/onderwerpen.js";
import { ONDERDELEN, soorten } from "../meldingen/soorten.js";
import { vertaalBericht } from "../taal/berichten.js";
import { BASIS, TALEN, vertaalBestand } from "../taal/index.js";
import { magNiet } from "../rechten/index.js";
import { heeftRecht } from "../rollen/index.js";
import { technisch } from "../techniek/stand.js";
import { getUser } from "../users.js";
import { GAT, Lezer, OF, regels, type Als, type Ruw } from "./lezen.js";
import { alleOnderdelen, keuzeVoor, onderdelenAan, staatUit } from "../gebruik/index.js";
import { HULP, ZELFDE } from "./hulp.js";
import { plat } from "../plat.js";

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web");

export interface Wijzer {
  soort: Ruw["soort"] | "hulp"; naar: string; titel: string;
  /** De weg erheen: "Instellingen", "Meldingen", "Stille uren". */
  pad: string[];
  /** Wat het scherm moet openklappen en aanwijzen, van buiten naar binnen (web/features/wijzen.js). Andere namen staan elk op een nieuwe regel. */
  plek: string[];
  uitleg: string; als: Als[];
  /** Alleen voor wie dit onderdeel aan heeft (src/gebruik), of juist alleen zolang iemand het nog niet heeft. */
  deel?: string; zonder?: string;
  /** De app of het recht (src/rechten) dat je hiervoor moet mogen. */
  recht?: string;
}
interface Woorden { titel: Set<string>; /** Andere woorden ervoor, die niet op het scherm staan. */ extra: Set<string>; plek: Set<string>; uitleg: Set<string>; /** De titel in elke taal, in losse woorden. */ titels: string[][] }
export interface Kijker { eigenaar: boolean; kosten: boolean; logboek: boolean; /** Mag bij het technisch beheer (src/techniek). */ techniek?: boolean; app: boolean; taal: string; /** Foto's die laten zien wat er gezocht wordt (photos/inhoud). */ fotos?: number[]; /** Notities die over hetzelfde gaan (betekenis). */ notities?: number[]; /** Alleen wat in deze omgeving hoort (src/omgevingen). */ omgeving?: number; delen?: string[]; /** De apps die iemand bij Meer kan toevoegen. */ kiesbaar?: string[]; /** Wat iemand niet mag: apps die elke cloud heeft, en rechten. */ magNiet?: string[] }
export const kijker = (me: number, o: { taal?: string; app?: boolean; omgeving?: number } = {}): Kijker => {
  const eigenaar = !!getUser(me)?.owner;
  return { eigenaar, kosten: heeftRecht(me, "kosten") || getSetting("cost_show_users") === "1", logboek: heeftRecht(me, "logboek"), techniek: technisch(me), app: !!o.app, omgeving: o.omgeving || undefined, delen: onderdelenAan(me), kiesbaar: keuzeVoor(me).map((o) => o.id), magNiet: magNiet(me), taal: o.taal && TALEN.includes(o.taal) ? o.taal : BASIS };
};

/** Losse woorden; "back-up" telt als "backup", en in de lijst ook als "back" en "up". */
const splits = (s: string) => plat(s).replace(/['’]s\b/g, "").split(/[^\p{L}\p{N}-]+/u).map((w) => w.replaceAll("-", "")).filter((w) => w.length > 1);
const woordenVan = (...s: string[]) => new Set([...splits(s.join(" ")), ...splits(s.join(" ").replaceAll("-", " "))]);

// ───────── De lijst maken ─────────

interface Taalversie { rauw: Ruw[]; tabs: Map<string, string>; nav: Map<string, string>; navEigenaar: Set<string>; menu: Menu }
/** De indeling van het menu: web/shared/menu.js. */
interface Regel { recht?: string; sec?: string; naar?: string; doe?: string; plek?: string; klik?: string; naam: string; sub?: string; als?: string[]; ook?: boolean; binnen?: "koppen" | "blok" | "heel" }
type Menu = Record<string, { naam: string; onder?: string; tab?: string; als?: string[]; regels: Regel[] }>;
/** De pagina's onder Meer (web/features/meer.js) gaan over één app: die komen uit src/gebruik. Apps van anderen, stijlen en foto's staan in hulp.ts. */
const APPS = ["meerApp", "meerAnderen", "meerStijlen", "meerFoto"];
/** In stappen, zodat het klaarzetten op de achtergrond de cloud niet ophoudt (`zetKlaar`). */
function* lees(taal: string): Generator<void, Taalversie> {
  const bestand = (f: string) => { const p = path.join(WEB, f); return fs.existsSync(p) ? vertaalBestand(taal, `web/${f}`, fs.readFileSync(p, "utf8")) : null; };
  const html = bestand("index.html")!, lezer = new Lezer(bestand), ids = new Map<string, [string, Als[]]>();
  const rauw = regels(html, "", (id, scherm, als) => ids.set(id, [scherm, als]));
  const tabs = new Map([...html.matchAll(/<button data-tab="(\w+)"[^>]*>.*?<span>([^<]+)<\/span>/g)].map((m) => [m[1], m[2]]));
  const nav = new Map([...html.matchAll(/<a href="#instellingen\/\w+" data-sec="(\w+)"[^>]*>([^<]+)</g)].map((m) => [m[1], m[2]]));
  const navEigenaar = new Set([...html.matchAll(/data-sec="(\w+)" data-owner/g)].map((m) => m[1]));
  for (const f of ["schermen", "features"].flatMap((map) => fs.readdirSync(path.join(WEB, map)).filter((x) => x.endsWith(".js")).sort().map((x) => `${map}/${x}`))) {
    yield;
    for (const s of lezer.schermen(f)) {
      if (s.sectie && s.naam) nav.set(s.sectie, s.naam);
      const [scherm, als] = s.sectie ? [`instellingen/${s.sectie}`, [] as Als[]] : ids.get(s.id ?? "") ?? ["", []];
      if (scherm && !APPS.includes(s.id ?? "")) rauw.push(...regels(s.html, scherm, undefined, als));
    }
  }
  const menu = lezer.gegevens("shared/menu.js", "MENU") as Menu;
  for (const [id, m] of Object.entries(menu)) if (id !== "begin") nav.set(id, m.naam);
  return { rauw, tabs, nav, navEigenaar, menu };
}

/** Alleen de zinnen die altijd zo op het scherm staan. */
const zonderGat = (s: string) => s.split(/(?<=[.?!…])\s+/).filter((z, i, alle) => !z.includes(GAT) && !/(^|\s)\/ /.test(z) && !alle[i + 1]?.startsWith("/ ") && !z.endsWith("…") && /\p{L}{2}/u.test(z)).join(" ").trim();
const heel = (s: string) => !!s && !s.includes(GAT) && !s.includes(OF) && /\p{L}{2}/u.test(s);

interface Alles { lijst: Map<string, Wijzer[]>; woorden: Woorden[] }
function* maak(): Generator<void, Alles> {
  const versies = new Map<string, Taalversie>(); for (const t of TALEN) versies.set(t, yield* lees(t));
  const nl = versies.get(BASIS)!;
  for (const [t, v] of versies) if (v.rauw.length !== nl.rauw.length) { console.error(`wegwijzer: ${t} heeft een andere indeling dan het Nederlands`); versies.delete(t); }
  const talen = [...versies.keys()], lijst = new Map(talen.map((t) => [t, [] as Wijzer[]])), woorden: Woorden[] = [];

  // In het menu staat hoe een scherm heet, in welke lijst het staat en voor wie het is. Zelfde plek in elke taal: [lijst, nummer].
  const BEGIN = "instellingen/begin", rij = new Map<string, [string, number]>();
  for (const [id, m] of Object.entries(nl.menu)) m.regels.forEach((r, i) => { if (r.sec && !r.ook) rij.set(r.sec, [id, i]); });
  const eigen = (als: string[] = []) => als.filter((a): a is Als => ["eigenaar", "kosten", "logboek", "app", "browser", "veiligwerken", "kastje", "gehuurd"].includes(a));
  const alsKop = (v: Taalversie, scherm: string, kop: string) => [kop, ...(v.rauw.find((r) => r.scherm === scherm && r.soort === "kop" && r.titel === kop)?.anders ?? [])].join("\n");
  /** De weg naar een lijst: "Instellingen", "Mijn cloud", "Mensen". Bij de instellingen van een app begint hij bij die app zelf. */
  const lijstPad = (v: Taalversie, id: string): string[] => {
    const m = v.menu[id];
    return id === "begin" ? [m.naam] : m.tab ? [v.tabs.get(m.tab) ?? m.tab, m.naam] : [...lijstPad(v, m.onder ?? "begin"), m.naam];
  };
  const lijstAls = (id: string): Als[] => { const m = nl.menu[id]; return [...eigen(m.als), ...(m.onder && id !== "nieuw" ? lijstAls(m.onder) : [])]; };
  /** Een scherm waarvan de kopjes op de lijst zelf staan (`binnen` in menu.js): dat heeft geen eigen naam meer in de app. */
  const losseKoppen = (sec: string) => { const p = rij.get(sec); return !!p && ["koppen", "heel"].includes(nl.menu[p[0]].regels[p[1]].binnen ?? ""); };
  const schermPad = (v: Taalversie, scherm: string): string[] => {
    const sec = /^instellingen\/(\w+)$/.exec(scherm)?.[1];
    if (!sec) return [v.tabs.get(scherm) ?? scherm];
    if (v.menu[sec]) return lijstPad(v, sec);
    const p = rij.get(sec);
    if (p && losseKoppen(sec)) return lijstPad(v, p[0]);
    return p ? [...lijstPad(v, p[0]), v.menu[p[0]].regels[p[1]].naam] : [...lijstPad(v, "begin"), v.nav.get(sec) ?? sec];
  };
  const schermAls = (scherm: string): Als[] => {
    const sec = /^instellingen\/(\w+)$/.exec(scherm)?.[1], p = sec ? rij.get(sec) : undefined;
    if (sec === "kosten") return ["kosten"]; // een gezinslid vindt zijn deel bij zijn account
    if (sec === "toegang" || sec === "logboek" || sec === "compliance") return ["logboek"]; // een controleur ook
    if (sec === "techniek") return ["techniek"]; // de eigenaar en wie het doet
    if (sec === "groepen") return []; // iedereen ziet zijn eigen groepen
    return scherm === "nodes" || (sec && nl.navEigenaar.has(sec)) ? ["eigenaar"] : sec && nl.menu[sec] ? lijstAls(sec) : p ? [...lijstAls(p[0]), ...eigen(nl.menu[p[0]].regels[p[1]].als)] : [];
  };

  /** Welke app of welk recht hierbij hoort: het scherm zelf, of een scherm bij de instellingen van een app. */
  const rechtVan = (naar: string) => {
    const [, tab, sec] = /^#(\w+)(?:\/(\w+))?/.exec(naar) ?? [], p = sec ? rij.get(sec) : undefined;
    if (tab !== "instellingen") return tab && `app-${tab}`;
    return sec && (p && nl.menu[p[0]].regels[p[1]].recht || `app-${nl.menu[sec]?.tab ?? (p && nl.menu[p[0]].tab) ?? sec}`);
  };
  /** Is een scherm er op een kastje niet (of juist alleen daar), dan geldt dat voor alles wat ernaartoe gaat. */
  const kastjeOfNiet = (naar: string) => { const p = rij.get(/^#instellingen\/([\w-]+)$/.exec(naar)?.[1] ?? ""); return p ? eigen(nl.menu[p[0]].regels[p[1]].als).filter((a) => a === "kastje" || a === "gehuurd") : []; };
  /** Zelfde plek in elke taal; `extra` telt mee bij het zoeken maar staat niet op het scherm. */
  const zet = (per: (taal: string, v: Taalversie) => Omit<Wijzer, "als" | "soort" | "naar"> & { anders?: string[] }, vast: Pick<Wijzer, "soort" | "naar" | "als">, extra = "") => {
    const w = { titel: "", plek: "", uitleg: "" }, titels: string[][] = [];
    for (const t of talen) {
      const { anders = [], ...r } = per(t, versies.get(t)!);
      lijst.get(t)!.push({ ...r, ...vast, als: [...new Set([...vast.als, ...kastjeOfNiet(vast.naar)])], uitleg: zonderGat(r.uitleg).slice(0, 500), recht: rechtVan(vast.naar) });
      titels.push([...new Set(splits(r.titel))].map(stam));
      w.titel += ` ${r.titel} ${anders.join(" ")}`; w.plek += ` ${r.pad.join(" ")}`; w.uitleg += ` ${r.uitleg}`;
    }
    woorden.push({ titel: woordenVan(w.titel), extra: woordenVan(extra), plek: woordenVan(w.plek), uitleg: woordenVan(w.uitleg), titels });
  };

  // De schermen zelf, met wat er bovenaan staat.
  const schermen = [...new Set(["vandaag", ...nl.tabs.keys(), ...[...nl.nav.keys()].map((s) => `instellingen/${s}`)])].filter((s) => !["zoeken", BEGIN].includes(s) && !losseKoppen(s.replace("instellingen/", "")));
  for (const scherm of schermen) {
    const sec = scherm.replace("instellingen/", ""), p = scherm !== sec ? rij.get(sec) : undefined, koppen = nl.rauw.flatMap((r, i) => (r.scherm === scherm && r.soort === "scherm" ? [i] : []));
    zet((_t, v) => {
      const pad = schermPad(v, scherm);
      return { titel: pad.at(-1)!, pad: pad.slice(0, -1), plek: p && nl.menu[p[0]].regels[p[1]].binnen ? [v.menu[p[0]].regels[p[1]].naam] : [], anders: [v.nav.get(sec) ?? "", ...(v.menu[sec]?.regels.filter((r) => r.binnen && losseKoppen(r.sec!)).map((r) => r.naam) ?? []), ...koppen.map((i) => v.rauw[i].titel).filter(heel)], uitleg: [...new Set([p ? v.menu[p[0]].regels[p[1]].sub ?? "" : "", ...koppen.map((i) => v.rauw[i].uitleg)].map(zonderGat).filter(Boolean).map((z) => z.replace(/[^.?!]$/, "$&.")))].join(" ") };
    }, { soort: "scherm", naar: `#${scherm}`, als: schermAls(scherm) });
  }

  // Koppen, keuzes en knoppen. Wat op veel plekken hetzelfde heet (Opslaan, Wachtwoord) wijst nergens heen.
  const plekken = new Map<string, Set<string>>();
  for (const r of nl.rauw) if (r.soort !== "kop") plekken.set(r.titel, (plekken.get(r.titel) ?? new Set()).add(`${r.scherm}|${r.kop}`));
  const gezien = new Map<string, number>();
  nl.rauw.forEach((r, i) => {
    if (!r.scherm || r.soort === "scherm" || !heel(r.titel) || (r.kop && !heel(r.kop))) return;
    if (["assistent", "vandaag", "zoeken"].includes(r.scherm)) return; // voorbeeldvragen en je eigen dag
    if (r.scherm === BEGIN) return; // het menu zelf komt hieronder
    if (r.soort !== "kop" && (plekken.get(r.titel)!.size > 2 || (r.soort === "knop" && !/\s/.test(r.titel)))) return;
    if (r.titel === r.kop) return;
    const sleutel = `${r.scherm}|${r.kop}|${r.titel}`, al = gezien.get(sleutel);
    if (al !== undefined) { if (!r.als.length) for (const l of lijst.values()) l[al].als = l[al].als.filter((a) => ["eigenaar", "kosten", "logboek", "techniek", "kastje", "gehuurd"].includes(a)); return; }
    gezien.set(sleutel, woorden.length);
    zet((_t, v) => {
      const x = v.rauw[i], kop = heel(x.kop) ? [x.kop] : [];
      return { titel: x.titel, anders: x.anders, pad: [...schermPad(v, r.scherm), ...kop], plek: [...kop.map((k) => alsKop(v, x.scherm, k)), [x.titel, ...(x.anders ?? [])].join("\n")], uitleg: x.uitleg };
    }, { soort: r.soort, naar: `#${r.scherm}`, als: [...schermAls(r.scherm), ...r.als] });
  });

  // Regels in het menu die geen eigen scherm hebben: een handeling, of een plek op een ander scherm.
  for (const [id, m] of Object.entries(nl.menu)) m.regels.forEach((r, i) => {
    if (r.sec || (r.naar && !r.klik && !r.plek)) return;
    zet((_t, v) => { const x = v.menu[id].regels[i]; return { titel: x.naam, uitleg: x.sub ?? "", pad: lijstPad(v, id), plek: [x.naam] }; }, { soort: "knop", naar: `#instellingen/${id}`, als: [...lijstAls(id), ...eigen(r.als)] });
  });

  // Elke app die je erbij kunt zetten: open hem als je hem hebt, en anders zijn pagina bij Meer.
  for (const o of alleOnderdelen()) {
    const app = (naar: string, wie: Pick<Wijzer, "deel" | "zonder">) => zet((t, v) => { const [titel, uitleg] = [o.naam, o.uitleg].map((x) => vertaalBericht(t, x, { los: true })); return { titel, uitleg, pad: [v.tabs.get("meer")!], plek: [], ...wie }; }, { soort: "scherm", naar, als: [] }, (o.kan ?? []).join(" "));
    if (o.scherm) app(`#deel/${o.id}`, { deel: o.id });
    app(`#meer/${o.id}`, { zonder: o.id });
  }

  for (const s of soorten()) zet((t, v) => { const [titel, uitleg, deel] = [s.naam, s.uitleg, ONDERDELEN[s.onderdeel]].map((x) => vertaalBericht(t, x, { los: true })); return { titel, uitleg, pad: [...schermPad(v, "instellingen/meldingen"), deel], plek: [deel, titel] }; }, { soort: "keuze", naar: "#instellingen/meldingen", als: s.eigenaar ? ["eigenaar"] : [], ...(s.deel ? { deel: s.deel } : {}) }, "notification");
  // De onderwerpen van Compliance staan ook op de server (src/compliance): de groep is een kop op het scherm, het onderwerp een
  // knop eronder. Als knop komt "Back-ups" van Compliance na het scherm waar je echt een back-up maakt.
  for (const [id, naam] of GROEPEN) {
    const plek = { soort: "kop", naar: "#instellingen/compliance", als: schermAls("instellingen/compliance") } as const, taal = (t: string, x: string) => vertaalBericht(t, x, { los: true });
    zet((t, v) => ({ titel: taal(t, naam), uitleg: "", pad: schermPad(v, "instellingen/compliance"), plek: [taal(t, naam)] }), plek);
    for (const o of ONDERWERPEN.filter((x) => x.groep === id)) zet((t, v) => ({ titel: taal(t, o.naam), uitleg: taal(t, o.wat), pad: [...schermPad(v, "instellingen/compliance"), taal(t, naam)], plek: [naam, o.naam].map((x) => taal(t, x)) }), { ...plek, soort: "knop" }, "audit");
  }
  for (const h of HULP) zet((t, v) => { const [titel, uitleg] = t === "en" ? h.en : h.nl, tab = v.tabs.get(/^#(\w+)/.exec(h.naar)?.[1] ?? ""), eigen = alleOnderdelen().find((o) => o.id === h.deel); return { titel, uitleg, pad: [eigen ? vertaalBericht(t, eigen.naam, { los: true }) : tab || (v.tabs.get("instellingen") ?? "Meer")], plek: [] }; }, { soort: "hulp", naar: h.naar, als: h.als ?? [], ...(h.deel ? { deel: h.deel } : {}) }, h.woorden);
  return { lijst, woorden };
}
let klaar: Alles | undefined;
const alles = (): Alles => { if (!klaar) { const m = maak(); let r = m.next(); while (!r.done) r = m.next(); klaar = r.value; } return klaar; };
/** De lijst alvast maken, met tussendoor ruimte voor anderen: het kost een grote server een seconde, een kleine veel meer. */
let maken: Promise<void> | undefined;
export const zetKlaar = (): Promise<void> => (klaar ? Promise.resolve() : (maken ??= (async () => {
  const m = maak();
  for (let r = m.next(); !klaar; r = m.next()) { if (r.done) klaar = r.value; else await new Promise((door) => setImmediate(door)); }
})().finally(() => { maken = undefined; })));
/** Alles wat deze persoon kan openen, in zijn taal (voor tests en controle). */
export const wijzers = (k: Kijker) => (alles().lijst.get(k.taal) ?? alles().lijst.get(BASIS)!).filter((w) => mag(w, k));

// ───────── Zoeken ─────────

/** Veilig werken kan de eigenaar vast bekijken voordat het aanstaat; de uitleg voor iedereen hoort er dan nog niet bij. */
const mag = (w: Wijzer, k: Kijker) => !(w.recht && k.magNiet?.includes(w.recht)) && !(w.deel && !k.delen?.includes(w.deel)) && !(w.zonder && k.delen?.includes(w.zonder)) && magApp(/^#meer\/([a-z-]+)$/.exec(w.naar)?.[1], k) && !(w.als.includes("eigenaar") && !k.eigenaar) && !(w.als.includes("kosten") && !k.kosten) && !(w.als.includes("logboek") && !k.logboek) && !(w.als.includes("techniek") && !k.eigenaar && !k.techniek) && !(w.als.includes("beheerder") && (k.eigenaar || !k.techniek)) && !(w.als.includes("browser") && k.app) && !(w.als.includes("veiligwerken") && !samenAan() && !(k.eigenaar && w.soort !== "hulp")) && !w.als.includes(opKastje() ? "gehuurd" : "kastje") && !staatUit(/^#([a-z-]+)/.exec(w.naar)?.[1] ?? "");
/** Een app die er in deze cloud niet is, of die een ander voor je dichthoudt, komt niet in beeld. */
function magApp(id: string | undefined, k: Kijker) { return !id || id === "anderen" || !!k.kiesbaar?.includes(id); }
/** Woorden die in elke vraag kunnen staan en niets zeggen over welke instelling iemand zoekt. */
const STOP = new Set(`de het een en of maar dus dat die dit deze er hier daar is zijn ben wordt worden heb hebben heeft ik je jij jouw u uw mij mijn me we wij ons onze ze zij hij
  wat wie waar wanneer welke hoe waarom kan kun kunt kunnen moet moeten mag wil willen zal zou ga gaat gaan doe doet doen staat staan in op aan uit van voor met naar bij om over tot door te als dan ook nog al wel niet geen iets alles
  zet zetten aanzetten uitzetten stel stellen instellen instelling instellingen vind vinden zoek zoeken verander veranderen wijzig wijzigen pas aanpassen maak maken krijg krijgen app eigen cloud graag even via modus mode iemand
  the an and or is are my your it to of for with on off in do does can how what where when why which find change set setting settings turn want need use`.split(/\s+/));
const stam = (w: string) => (w.length > 5 ? w.replace(/(en|es|s|e)$/, "") : w.length > 4 ? w.replace(/s$/, "") : w);
const zelfde = new Map<string, Set<string>>();
for (const groep of ZELFDE) for (const w of groep) { const k = stam(splits(w)[0]), s = zelfde.get(k) ?? new Set<string>(); groep.forEach((x) => { if (x !== w) s.add(stam(splits(x)[0])); }); zelfde.set(k, s); }

function raak(in_: Set<string>, w: string): number {
  if (in_.has(w)) return 1;
  let best = 0;
  if (w.length > 2) for (const x of in_) if (x.startsWith(w)) best = Math.max(best, x.length - w.length < 4 ? 0.95 : 0.75); else if (w.length > 4 && x.includes(w)) best = Math.max(best, 0.55);
  return best;
}
/** Hoeveel van de titel er in de vraag staat, van 0 tot 1: "Alles downloaden" past beter bij "alles downloaden" dan een lange zin. */
const past = (x: Woorden, vraag: string[]) => Math.max(...x.titels.map((t) => (t.length ? t.filter((w) => vraag.includes(w)).length / t.length : 0)));
const punten = (x: Woorden, w: string) => Math.max(4 * raak(x.titel, w), 3.4 * raak(x.extra, w), 2 * raak(x.plek, w), 1.3 * raak(x.uitleg, w));

/**
 * `streng` (de zoekbalk): elk woord moet kloppen. Anders (de assistent) telt hoeveel er klopt, want in een vraag staan ook woorden
 * die er niets mee te maken hebben.
 */
export function zoekWijzer(vraag: string, k: Kijker, streng: boolean): { w: Wijzer; punten: number }[] {
  const alle = [...new Set(splits(vraag.replace(/\bapp (?=wachtwoord|password)/i, "app-")))], nuttig = alle.filter((w) => !STOP.has(w)), zoek = (nuttig.length ? nuttig : streng ? alle : []).slice(0, 10).map(stam);
  if (!zoek.length) return [];
  // "Waar zet ik ... uit?" gaat over een instelling, niet over het scherm dat net zo heet.
  const instellen = !streng && alle.some((w) => /^(zet|zetten|stel|instell\w*|uit|uitzetten|aanzetten|verander\w*|wijzig\w*|turn|change|set|settings?)$/.test(w));
  const { woorden } = alles(), gevraagd = alle.map(stam), lijst = alles().lijst.get(k.taal) ?? alles().lijst.get(BASIS)!, uit: { w: Wijzer; punten: number }[] = [];
  lijst.forEach((w, i) => {
    if (!mag(w, k)) return;
    let som = 0, sterk = false, n = 0;
    for (const z of zoek) {
      const zelf = punten(woorden[i], z);
      let p = zelf; for (const s of zelfde.get(z) ?? []) p = Math.max(p, 0.7 * punten(woorden[i], s));
      if (!p && streng) return;
      if (p >= 1.9) sterk = true;
      if (p) n++;
      som += p;
    }
    if (!som || (!streng && !sterk)) return;
    // Bij gelijke woorden eerst het scherm, dan het blok, dan de losse keuze; en niet eerst wat alleen in de app op je telefoon kan.
    som = som / zoek.length + (streng ? 0 : 0.4 * (n - 1)) + { scherm: 0.5, kop: 0.35, hulp: 0.35, keuze: 0.2, knop: 0 }[w.soort] + (!streng ? 0 : w.soort === "knop" ? 0.4 : 0.8) * past(woorden[i], gevraagd) - (w.als.includes("app") && !k.app ? 0.6 : 0) + (instellen && w.naar.startsWith("#instellingen/") ? 0.1 : 0);
    uit.push({ w, punten: som });
  });
  uit.sort((a, b) => b.punten - a.punten);
  // Klopt nergens elk woord, dan liever wat het dichtst in de buurt komt.
  return uit.length || !streng || zoek.length < 2 ? uit : zoekWijzer(vraag, k, false).filter((x) => x.punten >= 1.4).slice(0, 5);
}

/**
 * Voor zoeken zonder verbinding (web/sw-zoeken.js): alles wat deze persoon kan openen, met per regel de woorden die niet op het scherm
 * staan (de andere talen, andere namen ervoor). Het toestel zoekt er zelf in.
 */
export function wijzersMee(k: Kijker) {
  const { woorden } = alles(), lijst = alles().lijst.get(k.taal) ?? alles().lijst.get(BASIS)!;
  return { stop: [...STOP], items: lijst.flatMap((w, i) => {
    if (!mag(w, k)) return [];
    const x = woorden[i], op = new Set(splits(w.titel)), ook = new Set([...x.titel, ...x.extra].filter((v) => !op.has(v)));
    for (const v of [...x.titel, ...x.extra]) for (const z of zelfde.get(stam(v)) ?? []) if (!op.has(z)) ook.add(z);
    return [{ titel: w.titel, sub: w.pad.join(" › "), tekst: w.uitleg.slice(0, 160), naar: w.naar, plek: w.plek, soort: w.soort, woorden: [...ook].join(" "), ...(w.als.includes("app") && !k.app ? { alleen: "app" } : {}) }];
  }) };
}
