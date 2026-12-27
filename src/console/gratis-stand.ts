/** De gratis route: welke je koos en hoe het met het proeftegoed staat. */
import * as aanStand from "./aanbieder-stand.js";
import type { AdminConfig } from "./vault.js";
import { upcApi, upcAuth } from "../cluster/adapters/upcloud.js";
import { exoBase, exoSign } from "../cluster/adapters/exoscale.js";

export type Modus = "gratis" | "standaard";
export type ProefId = "upcloud" | "exoscale";
/** Wat de gratis route bewaart in console.aanbieder (naast aanbieder.ts en benodigdheden.ts). */
export interface GratisState {
  /** Het gratis adres bij deSEC (bijv. esape.dedyn.io); `klaar` zodra het in de DNS te zien is. */
  gratisAdres?: { naam: string; at: number; klaar: boolean };
  /**
   * De server op starttegoed: bij welke aanbieder, wanneer gekoppeld, tot wanneer (ingevuld of geschat), het laatst
   * gelezen tegoed en het tegoed bij het begin; `verhuisd` = naar een betaalde server verhuisd.
   */
  proef?: { provider: ProefId; at: number; eind: number | null; eindBron: "ingevuld" | "geschat" | null; tegoed?: { bedrag: number; valuta: string; at: number } | null; startTegoed?: number | null; verhuisd?: number };
}
export type A = aanStand.AanbiederState & GratisState;
/** Tests: een vaste klok. */
export const gratisNet = { now: () => Date.now() };
export const now = () => gratisNet.now();
export const DAG = 86_400_000;
/** Wat de aanbieders met starttegoed zeggen (nagekeken op 12-10-2026; bronnen hierboven). */
export const PROEF: Record<ProefId, { naam: string; aanmelden: string; wat: string; tijdens: string; einde: string; eindeKort: string; dagen: number | null; startTegoed: number | null; backup: "scaleway" | "zelf"; backupUitleg: string; bron: string }> = {
  upcloud: {
    naam: "UpCloud",
    aanmelden: "https://hub.upcloud.com",
    wat: "Volgens UpCloud: elk nieuw account krijgt een gratis proefperiode van 7 dagen (met een actie soms langer, bijvoorbeeld 30 dagen met € 500 tegoed). Je bevestigt je identiteit met een creditcard; UpCloud belast die niet.",
    tijdens: "Tijdens de proef: hooguit 2 processors en 4 GB geheugen, en naar buiten alleen de webpoorten (80 en 443). Mail via SMTP kan dan niet; je Dienst verstuurt mail daarom via de webkoppeling van Scaleway.",
    einde: "Na de proef haalt UpCloud weg wat je hebt gemaakt, tenzij je vóór het einde minstens € 10 stort. Verhuis je Dienst daarom op tijd naar een betaalde server; de app doet dat met één tik.",
    eindeKort: "Daarna haalt UpCloud je server weg, tenzij je minstens € 10 stort.",
    dagen: 7,
    startTegoed: null,
    backup: "scaleway",
    backupUitleg: "Opslag bij UpCloud moet je met de hand aanmaken, en verdwijnt na de proef. Daarom komen de back-ups bij Scaleway: minder dan € 0,01 per maand, en ze blijven bestaan.",
    bron: "https://upcloud.com/docs/getting-started/free-trial/",
  },
  exoscale: {
    naam: "Exoscale",
    aanmelden: "https://portal.exoscale.com/register",
    wat: "Volgens Exoscale: € 20 tegoed (of CHF 20) direct na het aanmelden. Je slaat een creditcard op en kiest achteraf betalen; de kaart wordt pas belast als je meer gebruikt dan het tegoed.",
    tijdens: "Maak bij IAM een rol met Compute en Object Storage (SOS), en een API-sleutel met die rol. Met dezelfde sleutel komen de back-ups ook bij Exoscale, betaald van je tegoed.",
    einde: "Is het tegoed op, dan draait je server gewoon door en betaal je met je creditcard. Hoe lang het tegoed geldig is, zegt Exoscale niet precies. Verhuizen naar een goedkopere server kan altijd met één tik.",
    eindeKort: "Daarna betaal je Exoscale met je creditcard.",
    dagen: null,
    startTegoed: 20,
    backup: "zelf",
    backupUitleg: "De back-ups komen bij Exoscale (Object Storage), met dezelfde sleutel: betaald van je tegoed, daarna een klein bedrag voor een paar MB.",
    bron: "https://community.exoscale.com/platform/quick-start/",
  },
};
export const PROEF_IDS: ProefId[] = ["upcloud", "exoscale"];
/** € 7,99 */
export const euro = (n: number) => `€ ${n.toFixed(2).replace(".", ",")}`;
export const geld = (n: number, valuta: string) => (valuta === "EUR" ? euro(n) : `${valuta} ${n.toFixed(2).replace(".", ",")}`);
export const MAANDEN = ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"];
/** Jaar, maand en dag in Nederland. */
function ymd(ms: number) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Amsterdam", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
  return { y: Number(p.year), m: Number(p.month), d: Number(p.day) };
}
/** "19 oktober" (met het jaar erbij als dat niet dit jaar is). */
export function datum(ms: number) {
  const d = ymd(ms), n = ymd(now());
  return `${d.d} ${MAANDEN[d.m - 1]}${d.y !== n.y ? ` ${d.y}` : ""}`;
}
/** "2026-10-19" (voor een datumveld). */
export function isoDatum(ms: number) {
  const d = ymd(ms);
  return `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}`;
}
export type Con = AdminConfig["console"] & { aanbiederModus?: string };
/** "gratis" of "standaard" (zonder keuze: standaard, zoals het altijd was). */
export function modus(c: AdminConfig): Modus {
  return (c.console as Con).aanbiederModus === "gratis" ? "gratis" : "standaard";
}
/** De proef zoals de console hem laat zien (zonder netwerk; het tegoed is het laatst gelezen bedrag). */
export function proefView(a: A | null) {
  const p = a?.proef;
  const info = p ? PROEF[p.provider] : undefined;
  if (!a || !p || !info) return null;
  const t = now();
  const plek = a.server ? a.server.provider : a.removed ? null : a.hosting?.provider ?? null;
  const actief = plek === p.provider;
  const dagenOver = p.eind != null ? Math.ceil((p.eind - t) / DAG) : null;
  const tg = p.tegoed ?? null;
  const start = p.startTegoed ?? null;
  const procent = tg && start ? Math.max(0, Math.min(100, Math.round((tg.bedrag / start) * 100))) : null;
  const verlopen = p.eind != null && t >= p.eind;
  const eindTekst = p.eind != null ? `${p.eindBron === "geschat" ? "ongeveer " : ""}${datum(p.eind)}` : null;
  let soort: "verlopen" | "dagen" | "tegoed" | null = null;
  let waarschuwing: string | null = null;
  if (actief) {
    if (verlopen) { soort = "verlopen"; waarschuwing = `Je proefperiode bij ${info.naam} is voorbij. ${info.eindeKort} Verhuis je Dienst nu naar een betaalde server.`; }
    else if (dagenOver !== null && dagenOver <= 3) { soort = "dagen"; waarschuwing = `Je proefperiode bij ${info.naam} loopt ${dagenOver <= 1 ? "binnen een dag" : `over ${dagenOver} dagen`} af (${eindTekst}). ${info.eindeKort} Verhuis je Dienst op tijd naar een betaalde server.`; }
    else if (tg && (tg.bedrag <= 0 || (procent !== null && procent < 20))) { soort = "tegoed"; waarschuwing = `Je starttegoed bij ${info.naam} is bijna op (nog ${geld(Math.max(0, tg.bedrag), tg.valuta)}). ${info.eindeKort} Verhuis je Dienst op tijd naar een betaalde server.`; }
  }
  const titel = soort === "verlopen" ? "Proefperiode voorbij" : soort === "dagen" ? "Proefperiode bijna voorbij" : soort === "tegoed" ? "Starttegoed bijna op" : null;
  return {
    provider: p.provider, naam: info.naam, actief, verhuisd: !!p.verhuisd && !actief,
    eind: p.eind, eindBron: p.eindBron, eindTekst, eindDatum: p.eind != null ? isoDatum(p.eind) : null, dagenOver,
    tegoed: tg ? { bedrag: tg.bedrag, valuta: tg.valuta, at: tg.at } : null, startTegoed: start, procent,
    tegoedTekst: tg ? `${geld(tg.bedrag, tg.valuta)}${start ? ` van ${geld(start, tg.valuta)}` : ""}` : null,
    verlopen, soort, titel, waarschuwing,
    wat: info.wat, tijdens: info.tijdens, einde: info.einde, bron: info.bron, aanmelden: info.aanmelden,
  };
}
/**
 * Het tegoed lezen bij de aanbieder (alleen lezen): UpCloud GET /1.3/account → credits (centen), Exoscale
 * GET /v2/live-balance → balance. Lukt het niet, dan blijft het vorige bedrag staan. Geeft true als er iets nieuws is.
 */
export async function leesTegoed(a: A): Promise<boolean> {
  const p = a.proef;
  const f = p ? a.keys?.[p.provider] : undefined;
  if (!p || !f) return false;
  try {
    let bedrag: number, valuta = "EUR";
    if (p.provider === "upcloud") {
      const r = await fetch(`${upcApi()}/account`, { headers: { authorization: upcAuth(f) }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) return false;
      const cents = Number(((await r.json()) as { account?: { credits?: unknown } })?.account?.credits);
      if (!Number.isFinite(cents)) return false;
      bedrag = Math.round(cents) / 100;
    } else {
      const url = `${exoBase("ch-gva-2")}/live-balance`;
      const r = await fetch(url, { headers: { authorization: exoSign("GET", url, "", f.apiKey ?? "", f.apiSecret ?? "", Math.floor(Date.now() / 1000) + 600) }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) return false;
      const j = (await r.json()) as { balance?: unknown; currency?: unknown };
      const b = Number(j?.balance);
      if (!Number.isFinite(b)) return false;
      bedrag = Math.round(b * 100) / 100;
      valuta = String(j?.currency || "EUR").toUpperCase();
    }
    p.tegoed = { bedrag, valuta, at: now() };
    const basis = PROEF[p.provider].startTegoed ?? 0;
    p.startTegoed = Math.max(bedrag, p.startTegoed ?? basis);
    return true;
  } catch { return false; }
}
/** Het tegoed opnieuw lezen als dat langer dan 10 minuten geleden is (of `fresh`). */
export async function verversTegoed(c: AdminConfig, fresh: boolean) {
  const a = aanStand.existing(c) as A | null;
  const p = a?.proef;
  if (!a || !p || !proefView(a)?.actief) return false;
  if (!fresh && p.tegoed && now() - p.tegoed.at < 10 * 60_000) return false;
  return leesTegoed(a);
}
