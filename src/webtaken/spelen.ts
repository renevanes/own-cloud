// taal: niet vertalen (vaste woorden)
/**
 * De stappen van een webtaak nadoen in de browser op je server. Rustig, één ding tegelijk, zoals iemand dat zelf zou doen. Staat er iets anders dan bij het voordoen,
 * dan stopt de taak met een reden; hij gokt niet. Iets versturen, bestellen of wijzigen gebeurt alleen als er op dat moment iemand ja zegt.
 */
import { Mis, type Browser, type Opgehaald } from "./browser.js";
import { datum, type Doel, type Stap } from "./stappen.js";

export interface Omgang {
  /** Vandaag bij de gebruiker, jjjj-mm-dd. */
  dag: string;
  /** Vraagt om een ja. Kijkt er niemand mee, dan geeft dit niets terug en stopt de taak. */
  akkoord: (tekst: string, stap: number) => Promise<boolean | null>;
  bij?: (stap: number) => void;
  bestand: (b: Opgehaald) => Promise<void>;
  gelezen: (naam: string, waarde: string) => void;
}
/** Te vervangen in tests. */
export const tempo = { tussen: () => 600 + Math.random() * 900, zoek: 20_000, haal: 45_000 };
const slaap = (ms: number) => new Promise<void>((k) => setTimeout(k, ms));
interface Gevonden { n: number; waarom?: "geen" | "twijfel"; tekst?: string; vraag?: boolean }

/** Doet alles, of gooit een Mis met de reden. `aan` houdt bij bij welke stap we zijn. */
export async function speel(b: Browser, stappen: Stap[], o: Omgang, aan: { stap: number }): Promise<void> {
  const kijk = async () => { const s = await b.rust(); if (s.mens) throw new Mis("mens"); if (s.aanmelden) throw new Mis("inloggen"); return s; };
  /** Wachten tot de knop of het veld er is. Een melding over cookies gaat onderweg weg. */
  const vind = async (wat: Doel, welke = "deze", mis = "knop"): Promise<Gevonden> => {
    const eind = Date.now() + tempo.zoek; let g: Gevonden;
    for (let keer = 0; ; keer++) {
      g = await b.robot<Gevonden>("zoek", wat, welke); if (g.n) return g;
      if (keer === 0 || keer === 4) { await b.robot("cookies"); await kijk(); }
      if (Date.now() > eind) throw new Mis(g.waarom === "twijfel" ? "twijfel" : mis); await slaap(500);
    }
  };
  const vraag = async (tekst: string, i: number) => { const ja = await o.akkoord(tekst, i); if (ja === null) throw new Mis("akkoord"); if (!ja) throw new Mis("nee"); };
  const gelukt = (r: { ok: boolean; waarom?: string }, mis: string) => { if (!r.ok) throw new Mis(r.waarom === "twijfel" ? "twijfel" : mis); };

  for (const [i, s] of stappen.entries()) {
    aan.stap = i + 1; o.bij?.(i + 1); if (i) await slaap(tempo.tussen());
    let ja = false; b.vraag = () => ja; // "Weet je het zeker?" van de website: alleen na een ja op deze stap
    if (s.doe === "open") { await b.ga(s.adres); await b.rust(); await b.robot("cookies"); await kijk(); }
    else if (s.doe === "klik") {
      const g = await vind(s.wat); if (s.vraag || g.vraag) { await vraag(g.tekst ?? "", i + 1); ja = true; }
      gelukt(await b.robot("klik", s.wat), "knop"); await slaap(300); await kijk();
    }
    else if (s.doe === "vul") {
      await vind(s.wat, "deze", "veld"); const e = s.enter ? await b.robot<{ vraag: boolean; tekst: string }>("enterVraagt", s.wat) : null; if (s.enter && (s.vraag || e?.vraag)) { await vraag(e?.tekst ?? "", i + 1); ja = true; }
      gelukt(await b.robot("vul", s.wat, s.dag ? datum(s.dag, s.vorm ?? "dd-mm-jjjj", o.dag) : s.tekst ?? "", !!s.enter), "veld"); if (s.enter) { await slaap(300); await kijk(); }
    }
    else if (s.doe === "kies") { await vind(s.wat, "deze", "veld"); gelukt(await b.robot("kies", s.wat, s.tekst), "veld"); await kijk(); }
    else if (s.doe === "wacht") { const eind = Date.now() + tempo.zoek; while (!(await b.robot<{ ja: boolean }>("staatEr", s.tekst)).ja) { if (Date.now() > eind) { await kijk(); throw new Mis("tekst"); } await slaap(500); } }
    else if (s.doe === "lees") { await vind(s.wat, "deze", "tekst"); const r = await b.robot<{ ok: boolean; waarde?: string; waarom?: string }>("lees", s.wat); gelukt(r, "tekst"); o.gelezen(s.naam, r.waarde ?? ""); }
    else if (s.doe === "download") {
      const { n, vraag: v, tekst } = await vind(s.wat, s.welke); let mis = 0; if (v) await vraag(tekst ?? "", i + 1);
      for (let k = 0; k < Math.min(n, 100); k++) {
        if (k) await slaap(tempo.tussen());
        const er = b.begonnen, al = b.bestanden.length; gelukt(await b.robot("klik", s.wat, s.welke, k), "knop");
        const eind = Date.now() + tempo.haal; while ((b.begonnen === er || b.haaltOp()) && Date.now() < eind) { await b.stand(); await slaap(250); }
        if (b.bestanden.length === al) { mis++; if (n === 1) await kijk(); if (mis > 2 || n === 1) throw new Mis("bestand"); continue; }
        for (const f of b.bestanden.slice(al)) await o.bestand(f);
      }
      if (mis) throw new Mis("deels");
    }
  }
}
