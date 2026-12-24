/**
 * De wegwijzer: elk scherm en elke instelling van de app, om te doorzoeken. Voor de zoekbalk (src/zoeken.ts) en voor de assistent
 * (src/assistent), die er vragen als "waar zet ik meldingen uit?" mee beantwoordt.
 *
 * De lijst komt uit de schermen zelf (lezen.ts), de soorten meldingen uit src/meldingen en losse handelingen uit hulp.ts. Hij wordt
 * bij de eerste zoekvraag gemaakt en blijft in het geheugen. Je zoekt altijd in alle talen tegelijk; je ziet je eigen taal.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getSetting } from "../db.js";
import { ONDERDELEN, soorten } from "../meldingen/soorten.js";
import { vertaalBericht } from "../taal/berichten.js";
import { BASIS, TALEN, vertaalBestand } from "../taal/index.js";
import { getUser } from "../users.js";
import { GAT, Lezer, OF, regels, type Als, type Ruw } from "./lezen.js";
import { HULP, ZELFDE } from "./hulp.js";

const WEB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../web");

export interface Wijzer {
  soort: Ruw["soort"] | "hulp"; naar: string; titel: string;
  /** De weg erheen: "Meer", "Instellingen", "Meldingen", "Stille uren". */
  pad: string[];
  /** Wat het scherm moet openklappen en aanwijzen, van buiten naar binnen (web/features/wijzen.js). Andere namen staan elk op een nieuwe regel. */
  plek: string[];
  uitleg: string; als: Als[];
}
interface Woorden { titel: Set<string>; plek: Set<string>; uitleg: Set<string> }
export interface Kijker { eigenaar: boolean; kosten: boolean; app: boolean; taal: string; /** Foto's die laten zien wat er gezocht wordt (photos/inhoud). */ fotos?: number[] }
export const kijker = (me: number, o: { taal?: string; app?: boolean } = {}): Kijker => {
  const eigenaar = !!getUser(me)?.owner;
  return { eigenaar, kosten: eigenaar || getSetting("cost_show_users") === "1", app: !!o.app, taal: o.taal && TALEN.includes(o.taal) ? o.taal : BASIS };
};

export const plat = (s: unknown) => String(s ?? "").replace(/[^\x00-\x7f]+/g, (d) => d.normalize("NFD").replace(/\p{M}/gu, "")).toLowerCase();
/** Losse woorden; "back-up" telt als "backup", en in de lijst ook als "back" en "up". */
const splits = (s: string) => plat(s).replace(/['’]s\b/g, "").split(/[^\p{L}\p{N}-]+/u).map((w) => w.replaceAll("-", "")).filter((w) => w.length > 1);
const woordenVan = (...s: string[]) => new Set([...splits(s.join(" ")), ...splits(s.join(" ").replaceAll("-", " "))]);

// ───────── De lijst maken ─────────

interface Taalversie { rauw: Ruw[]; tabs: Map<string, string>; nav: Map<string, string>; navEigenaar: Set<string> }
function lees(taal: string): Taalversie {
  const bestand = (f: string) => { const p = path.join(WEB, f); return fs.existsSync(p) ? vertaalBestand(taal, `web/${f}`, fs.readFileSync(p, "utf8")) : null; };
  const html = bestand("index.html")!, lezer = new Lezer(bestand), ids = new Map<string, [string, Als[]]>();
  const rauw = regels(html, "", (id, scherm, als) => ids.set(id, [scherm, als]));
  const tabs = new Map([...html.matchAll(/<button data-tab="(\w+)"[^>]*>.*?<span>([^<]+)<\/span>/g)].map((m) => [m[1], m[2]]));
  const nav = new Map([...html.matchAll(/<a href="#instellingen\/\w+" data-sec="(\w+)"[^>]*>([^<]+)</g)].map((m) => [m[1], m[2]]));
  const navEigenaar = new Set([...html.matchAll(/data-sec="(\w+)" data-owner/g)].map((m) => m[1]));
  for (const f of ["app.js", ...fs.readdirSync(path.join(WEB, "features")).filter((x) => x.endsWith(".js")).sort().map((x) => `features/${x}`)]) {
    for (const s of lezer.schermen(f)) {
      if (s.sectie && s.naam) nav.set(s.sectie, s.naam);
      const [scherm, als] = s.sectie ? [`instellingen/${s.sectie}`, [] as Als[]] : ids.get(s.id ?? "") ?? ["", []];
      if (scherm) rauw.push(...regels(s.html, scherm, undefined, als));
    }
  }
  return { rauw, tabs, nav, navEigenaar };
}

/** Alleen de zinnen die altijd zo op het scherm staan. */
const zonderGat = (s: string) => s.split(/(?<=[.?!…])\s+/).filter((z, i, alle) => !z.includes(GAT) && !/(^|\s)\/ /.test(z) && !alle[i + 1]?.startsWith("/ ") && !z.endsWith("…") && /\p{L}{2}/u.test(z)).join(" ").trim();
const heel = (s: string) => !!s && !s.includes(GAT) && !s.includes(OF) && /\p{L}{2}/u.test(s);

function maak(): { lijst: Map<string, Wijzer[]>; woorden: Woorden[] } {
  const versies = new Map(TALEN.map((t) => [t, lees(t)])), nl = versies.get(BASIS)!;
  for (const [t, v] of versies) if (v.rauw.length !== nl.rauw.length) { console.error(`wegwijzer: ${t} heeft een andere indeling dan het Nederlands`); versies.delete(t); }
  const talen = [...versies.keys()], lijst = new Map(talen.map((t) => [t, [] as Wijzer[]])), woorden: Woorden[] = [];

  // Op Meer staat hoe een scherm heet, in welke groep het staat en voor wie het is.
  const MEER = "instellingen/meer", rij = new Map<string, number>(), eigen = (naar?: string) => /^#instellingen\/(\w+)$/.exec(naar ?? "")?.[1];
  nl.rauw.forEach((r, i) => { const sec = eigen(r.naar); if (r.scherm === MEER && sec && heel(r.titel) && !rij.has(sec) && !(sec === "telefoon" && r.als.includes("app"))) rij.set(sec, i); });
  const groep = (v: Taalversie, i: number) => (heel(v.rauw[i].kop) ? [v.rauw[i].kop] : []);
  const alsKop = (v: Taalversie, scherm: string, kop: string) => [kop, ...(v.rauw.find((r) => r.scherm === scherm && r.soort === "kop" && r.titel === kop)?.anders ?? [])].join("\n");
  const schermPad = (v: Taalversie, scherm: string, als: Als[] = []): string[] => {
    const sec = /^instellingen\/(\w+)$/.exec(scherm)?.[1], meer = v.tabs.get("instellingen") ?? "Meer";
    if (!sec) return [v.tabs.get(scherm) ?? scherm];
    const i = rij.get(sec);
    if (sec === "telefoon" && i !== undefined) {
      // Dit scherm heet in de app anders dan in een browser.
      const naam = v.rauw.find((r) => r.scherm === MEER && r.soort === "kop" && r.titel === v.rauw[i].kop);
      return als.includes("app") ? [meer, v.rauw[i].kop] : [meer, naam?.anders?.[0] ?? v.rauw[i].kop, v.rauw[i].titel];
    }
    return i === undefined ? [meer, v.nav.get(sec) ?? sec] : [meer, ...groep(v, i), v.rauw[i].titel];
  };
  const schermAls = (scherm: string): Als[] => {
    const sec = /^instellingen\/(\w+)$/.exec(scherm)?.[1], i = sec ? rij.get(sec) : undefined;
    return scherm === "nodes" || (sec && nl.navEigenaar.has(sec)) ? ["eigenaar"] : i === undefined ? [] : nl.rauw[i].als.filter((a) => a !== "browser" && a !== "app");
  };

  /** Zelfde plek in elke taal; `extra` telt mee bij het zoeken maar staat niet op het scherm. */
  const zet = (per: (taal: string, v: Taalversie) => Omit<Wijzer, "als" | "soort" | "naar"> & { anders?: string[] }, vast: Pick<Wijzer, "soort" | "naar" | "als">, extra = "") => {
    const w = { titel: "", plek: "", uitleg: "" };
    for (const t of talen) {
      const { anders = [], ...r } = per(t, versies.get(t)!);
      lijst.get(t)!.push({ ...r, ...vast, als: [...new Set(vast.als)], uitleg: zonderGat(r.uitleg).slice(0, 500) });
      w.titel += ` ${r.titel} ${anders.join(" ")}`; w.plek += ` ${r.pad.join(" ")}`; w.uitleg += ` ${r.uitleg}`;
    }
    woorden.push({ titel: woordenVan(w.titel, extra), plek: woordenVan(w.plek), uitleg: woordenVan(w.uitleg) });
  };

  // De schermen zelf, met wat er bovenaan staat.
  const schermen = [...new Set(["vandaag", ...nl.tabs.keys(), ...[...nl.nav.keys()].map((s) => `instellingen/${s}`)])].filter((s) => !["instellingen", "zoeken", MEER].includes(s));
  for (const scherm of schermen) {
    const sec = scherm.replace("instellingen/", ""), meer = scherm !== sec ? rij.get(sec) : undefined, koppen = nl.rauw.flatMap((r, i) => (r.scherm === scherm && r.soort === "scherm" ? [i] : []));
    zet((_t, v) => {
      const pad = schermPad(v, scherm);
      return { titel: pad.at(-1)!, pad: pad.slice(0, -1), plek: [], anders: [v.nav.get(sec) ?? "", ...koppen.map((i) => v.rauw[i].titel).filter(heel)], uitleg: [...new Set([meer === undefined ? "" : v.rauw[meer].uitleg.split(" / ")[0], ...koppen.map((i) => v.rauw[i].uitleg)].map(zonderGat).filter(Boolean).map((z) => z.replace(/[^.?!]$/, "$&.")))].join(" ") };
    }, { soort: "scherm", naar: `#${scherm}`, als: schermAls(scherm) });
  }

  // Koppen, keuzes en knoppen. Wat op veel plekken hetzelfde heet (Opslaan, Wachtwoord) wijst nergens heen.
  const plekken = new Map<string, Set<string>>();
  for (const r of nl.rauw) if (r.soort !== "kop") plekken.set(r.titel, (plekken.get(r.titel) ?? new Set()).add(`${r.scherm}|${r.kop}`));
  const gezien = new Map<string, number>();
  nl.rauw.forEach((r, i) => {
    if (!r.scherm || r.soort === "scherm" || !heel(r.titel) || (r.kop && !heel(r.kop))) return;
    if (["assistent", "vandaag", "zoeken"].includes(r.scherm)) return; // voorbeeldvragen en je eigen dag
    const inMeer = r.scherm === MEER, sec = eigen(r.naar);
    if (inMeer && (r.soort === "kop" || (sec && rij.get(sec) === i) || /^#(taken|notities|contacten|assistent|nodes)$/.test(r.naar ?? "") || r.naar === "/kluis/")) return;
    if (inMeer && sec && sec !== "telefoon") return;
    if (r.soort !== "kop" && !inMeer && (plekken.get(r.titel)!.size > 2 || (r.soort === "knop" && !/\s/.test(r.titel)))) return;
    if (r.titel === r.kop) return;
    const sleutel = `${r.scherm}|${r.kop}|${r.titel}`, al = gezien.get(sleutel);
    if (al !== undefined) { if (!r.als.length) for (const l of lijst.values()) l[al].als = l[al].als.filter((a) => a === "eigenaar" || a === "kosten"); return; }
    gezien.set(sleutel, woorden.length);
    zet((_t, v) => {
      const x = v.rauw[i], kop = heel(x.kop) ? [x.kop] : [];
      return { titel: x.titel, anders: x.anders, pad: [...(inMeer ? [v.tabs.get("instellingen") ?? "Meer"] : schermPad(v, r.scherm, r.als)), ...kop], plek: [...kop.map((k) => alsKop(v, x.scherm, k)), [x.titel, ...(x.anders ?? [])].join("\n")], uitleg: x.uitleg };
    }, { soort: r.soort, naar: inMeer ? (sec ? r.naar! : "#instellingen/meer") : `#${r.scherm}`, als: [...schermAls(r.scherm), ...r.als] });
  });

  for (const s of soorten()) zet((t, v) => { const [titel, uitleg, deel] = [s.naam, s.uitleg, ONDERDELEN[s.onderdeel]].map((x) => vertaalBericht(t, x, { los: true })); return { titel, uitleg, pad: [...schermPad(v, "instellingen/meldingen"), deel], plek: [deel, titel] }; }, { soort: "keuze", naar: "#instellingen/meldingen", als: s.eigenaar ? ["eigenaar"] : [] }, "notification");
  for (const h of HULP) zet((t, v) => { const [titel, uitleg] = t === "en" ? h.en : h.nl, tab = v.tabs.get(/^#(\w+)/.exec(h.naar)?.[1] ?? ""); return { titel, uitleg, pad: tab ? [tab] : [v.tabs.get("instellingen") ?? "Meer"], plek: [] }; }, { soort: "hulp", naar: h.naar, als: [] }, h.woorden);
  return { lijst, woorden };
}
let klaar: ReturnType<typeof maak> | undefined;
const alles = () => (klaar ??= maak());
/** Alles wat deze persoon kan openen, in zijn taal (voor tests en controle). */
export const wijzers = (k: Kijker) => (alles().lijst.get(k.taal) ?? alles().lijst.get(BASIS)!).filter((w) => mag(w, k));

// ───────── Zoeken ─────────

const mag = (w: Wijzer, k: Kijker) => !(w.als.includes("eigenaar") && !k.eigenaar) && !(w.als.includes("kosten") && !k.kosten) && !(w.als.includes("browser") && k.app);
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
const punten = (x: Woorden, w: string) => Math.max(4 * raak(x.titel, w), 2 * raak(x.plek, w), 1.3 * raak(x.uitleg, w));

/**
 * `streng` (de zoekbalk): elk woord moet kloppen. Anders (de assistent) telt hoeveel er klopt, want in een vraag staan ook woorden
 * die er niets mee te maken hebben.
 */
export function zoekWijzer(vraag: string, k: Kijker, streng: boolean): { w: Wijzer; punten: number }[] {
  const alle = [...new Set(splits(vraag))], nuttig = alle.filter((w) => !STOP.has(w)), zoek = (nuttig.length ? nuttig : streng ? alle : []).slice(0, 10).map(stam);
  if (!zoek.length) return [];
  // "Waar zet ik ... uit?" gaat over een instelling, niet over het scherm dat net zo heet.
  const instellen = !streng && alle.some((w) => /^(zet|zetten|stel|instell\w*|uit|uitzetten|aanzetten|verander\w*|wijzig\w*|turn|change|set|settings?)$/.test(w));
  const { woorden } = alles(), lijst = alles().lijst.get(k.taal) ?? alles().lijst.get(BASIS)!, uit: { w: Wijzer; punten: number }[] = [];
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
    som = som / zoek.length + (streng ? 0 : 0.4 * (n - 1)) + { scherm: 0.5, kop: 0.35, hulp: 0.35, keuze: 0.2, knop: 0 }[w.soort] - (w.als.includes("app") && !k.app ? 0.6 : 0) + (instellen && w.naar.startsWith("#instellingen/") ? 0.1 : 0);
    uit.push({ w, punten: som });
  });
  uit.sort((a, b) => b.punten - a.punten);
  // Klopt nergens elk woord, dan liever wat het dichtst in de buurt komt.
  return uit.length || !streng || zoek.length < 2 ? uit : zoekWijzer(vraag, k, false).filter((x) => x.punten >= 1.4).slice(0, 5);
}
