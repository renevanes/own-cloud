/**
 * Een bericht nakijken vlak voor het naar buiten gaat: staat er iets gevoeligs in, zit er iets verborgens in een bijlage, ziet iedereen elkaars adres, of klopt
 * een adres misschien niet? Wat er dan gebeurt kiest de eigenaar bij Regels (regels.ts). Alles gebeurt op deze server, met vaste regels en zonder AI.
 *
 * De app stuurt `nagekeken` mee: wat iemand al zag en toch wilde versturen. Zonder dat veld (een oude app, een mailprogramma, een koppeling) kunnen we niets
 * vragen, en geldt alleen wat een regel echt tegenhoudt.
 *
 * Mail binnen je eigen cloud kijken we niet na. Wat niet te lezen is (een foto, een bestand met een wachtwoord) gaat gewoon door: dat staat ook in de uitleg.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { geldt } from "../beleid/index.js";
import { uploadDir } from "../bestanden/store.js";
import { db } from "../db.js";
import { documentTekst } from "../documenttekst.js";
import { leesApart } from "../documentdraad.js";
import { onsDomein } from "../domeinen/index.js";
import { bekenden, isMine, oudeOntvanger } from "../mail/adressen.js";
import { mailOutOpen } from "../mail/slot.js";
import { platteTekst } from "../platteTekst.js";
import { bedoelde, openbaar } from "./adres.js";
import "./regels.js";
import { tel } from "./tellen.js";
import { KIJKT_IN, type Verborgen } from "./verborgen.js";
import { naamVerraadt, zoekGevoelig, type Vondst } from "./zoek.js";

export interface TeKijken {
  aan: string[]; bcc?: string[]; subject: string; text: string; html?: string;
  bijlagen?: { filename: string; content: Buffer }[];
  /** Het bericht waar dit een antwoord op is. */
  antwoordOp?: number;
}
/** Eén ding om naar te kijken. Nooit met de gegevens zelf erin, alleen welke soort en waar. */
export type Punt = { id: string; doe: "vragen" | "tegenhouden" } & (
  | { soort: "gevoelig"; wat: Vondst[]; bestand?: string }
  | { soort: "verborgen"; wat: Verborgen[]; bestand: string }
  | { soort: "adressen"; aantal: number }
  | { soort: "tikfout"; adres: string; bedoeld: string }
  | { soort: "nieuw"; adressen: string[] });
type Los = Punt extends infer P ? (P extends Punt ? Omit<P, "id"> : never) : never;

/** Zo lang mag het lezen van alle bijlagen samen duren; wat dan nog niet gelezen is, gaat door. Voor de proef te veranderen. */
export const grenzen = { bijlagen: 8000, bestand: 25 * 1024 ** 2, tekst: 400_000 };
const kaal = (a: string) => (/<([^<>]+)>/.exec(a)?.[1] ?? a).trim().toLowerCase();
const merk = (s: string | Buffer) => crypto.createHash("sha256").update(s).digest("base64url").slice(0, 22);
/** Het merkteken hangt af van wat er gevonden is: komt er na het nakijken iets bij, dan vragen we het opnieuw. */
const punt = (p: Los): Punt => ({ id: merk(JSON.stringify({ ...p, doe: undefined })), ...p }) as Punt;

// ───────── Bijlagen ─────────

interface Gezien { gevoelig: Vondst[]; verborgen: Verborgen[] }
/** Wat we net al lazen: na "Toch versturen" komt hetzelfde bericht nog eens langs. Alleen de uitslag, nooit de tekst. */
const gezien = new Map<string, Gezien>();
async function lees(naam: string, content: Buffer): Promise<Gezien> {
  const soort = /\.([a-z0-9]+)$/i.exec(naam)?.[1].toLowerCase() ?? "", map = uploadDir(), file = path.join(map, `bijlage.${soort || "bin"}`);
  try {
    fs.writeFileSync(file, content);
    const tekst = await documentTekst(file, `bijlage.${soort}`, grenzen.tekst).catch(() => "");
    const verborgen: Verborgen[] = KIJKT_IN[soort] ? await leesApart({ file, naam: "bijlage", soort, max: 0, verborgen: true }).then(JSON.parse, () => []) : [];
    return { gevoelig: zoekGevoelig(tekst, { document: true }), verborgen };
  } finally { fs.rmSync(map, { recursive: true, force: true }); }
}
async function bekijk(lijst: { filename: string; content: Buffer }[]): Promise<{ naam: string; merk: string; uit: Gezien }[]> {
  const klaar = Date.now() + grenzen.bijlagen, uit: { naam: string; merk: string; uit: Gezien }[] = [];
  for (const a of lijst) {
    const sleutel = `${merk(a.content)}${path.extname(a.filename).toLowerCase()}`;
    let g = gezien.get(sleutel);
    if (!g && a.content.length <= grenzen.bestand && Date.now() < klaar) {
      const werk = lees(a.filename, a.content).then((x) => { if (gezien.size > 200) gezien.clear(); gezien.set(sleutel, x); return x; }).catch(() => undefined);
      let t: NodeJS.Timeout | number | undefined; g = await Promise.race([werk, new Promise<undefined>((r) => { t = setTimeout(r, klaar - Date.now()); })]); clearTimeout(t);
    }
    const naam = naamVerraadt(a.filename);
    uit.push({ naam: a.filename.slice(0, 200), merk: sleutel, uit: { gevoelig: g?.gevoelig.length ? g.gevoelig : naam ? [naam] : [], verborgen: g?.verborgen ?? [] } });
  }
  return uit;
}

// ───────── Het bericht ─────────

const adressenVan = (json: string | null): string[] => { try { return (JSON.parse(json || "[]") as { address?: string }[]).map((a) => (a.address ?? "").toLowerCase()).filter(Boolean); } catch { return []; } };
/** Alleen wat je zelf schreef, zonder het bericht waar je op antwoordt. */
const eigenTekst = (t: string) => t.split("\n").filter((r) => !/^\s*>/.test(r)).join("\n");

/** `vragen: false`: alleen kijken naar wat een regel echt tegenhoudt. */
export async function kijkNa(wie: number, postvak: number, b: TeKijken, { vragen = true } = {}): Promise<Punt[]> {
  const mijn = isMine(postvak), uniek = (l: string[]) => [...new Set(l.map(kaal).filter((a) => a.includes("@")))];
  const zichtbaar = uniek(b.aan), alle = uniek([...b.aan, ...(b.bcc ?? [])]), buiten = alle.filter((a) => !onsDomein(a.split("@")[1]) && !mijn(a));
  if (!buiten.length || !mailOutOpen()) return []; // staat mail naar buiten uit, dan zegt het versturen dat zelf
  const regel = (id: string) => { const w = geldt(id, wie).waarde as string; return w === "niet" || (!vragen && w !== "tegenhouden") ? null : w; };
  const uit: Punt[] = [], bij = (p: Los) => { if (vragen || p.doe === "tegenhouden") uit.push(punt(p)); };

  const orig = b.antwoordOp ? db.prepare("SELECT from_addr, to_addrs, cc_addrs FROM messages WHERE id = ?").get(b.antwoordOp) as { from_addr: string | null; to_addrs: string | null; cc_addrs: string | null } | undefined : undefined;
  const inGesprek = new Set(orig ? [(orig.from_addr ?? "").toLowerCase(), ...adressenVan(orig.to_addrs), ...adressenVan(orig.cc_addrs)] : []);

  const gevoelig = regel("lek-gevoelig"), verborgen = regel("lek-verborgen"), veel = regel("lek-adressen"), nieuw = vragen ? geldt("lek-nieuw", wie).waarde : "niet";
  if (gevoelig) {
    // Wat de ander zelf schreef, stuur je hem gewoon terug. Komt er iemand bij, dan telt alles mee.
    const alles = b.text || (b.html ? platteTekst(b.html) : ""), tekst = orig && buiten.every((a) => inGesprek.has(a)) ? eigenTekst(alles) : alles;
    const wat = zoekGevoelig(`${b.subject}\n\n${tekst}`);
    if (wat.length) bij({ soort: "gevoelig", doe: gevoelig === "tegenhouden" && wat.some((v) => v.zeker) ? "tegenhouden" : "vragen", wat });
  }
  if ((gevoelig || verborgen) && b.bijlagen?.length) for (const { naam, uit: g } of await bekijk(b.bijlagen)) {
    if (gevoelig && g.gevoelig.length) bij({ soort: "gevoelig", doe: gevoelig === "tegenhouden" && g.gevoelig.some((v) => v.zeker) ? "tegenhouden" : "vragen", wat: g.gevoelig, bestand: naam });
    if (verborgen && g.verborgen.length) bij({ soort: "verborgen", doe: verborgen as "vragen", wat: g.verborgen, bestand: naam });
  }
  if (veel && zichtbaar.length >= (geldt("lek-adressen-vanaf", wie).waarde as number)) {
    // Samen bij één bedrijf, of samen al in dit gesprek: dan kennen ze elkaars adres.
    const vreemd = zichtbaar.filter((a) => !mijn(a) && !onsDomein(a.split("@")[1])), domeinen = new Set(vreemd.map((a) => a.split("@")[1]));
    if (vreemd.length && !(domeinen.size === 1 && !openbaar([...domeinen][0])) && !zichtbaar.every((a) => inGesprek.has(a) || mijn(a))) bij({ soort: "adressen", doe: veel as "vragen", aantal: zichtbaar.length });
  }
  if (nieuw !== "niet") {
    const ken = await bekenden(postvak, wie), vreemd = buiten.filter((a) => !ken.has(a) && !inGesprek.has(a)), los: string[] = [];
    for (const a of vreemd.slice(0, 50)) {
      if (await oudeOntvanger(postvak, a)) continue;
      const beter = bedoelde(a, ken);
      if (beter) bij({ soort: "tikfout", doe: "vragen", adres: a, bedoeld: beter }); else los.push(a);
    }
    if (los.length && (nieuw === "altijd" || b.bijlagen?.length)) bij({ soort: "nieuw", doe: "vragen", adressen: los });
  }
  return uit;
}

const REDEN: Record<Punt["soort"], string> = {
  gevoelig: "Je cloud houdt dit bericht tegen: er staan gevoelige gegevens in, zoals een burgerservicenummer of een wachtwoord.",
  verborgen: "Je cloud houdt dit bericht tegen: in een bijlage zitten verborgen gegevens.",
  adressen: "Je cloud houdt dit bericht tegen: iedereen kan alle adressen zien. Zet ze in Bcc.",
  tikfout: "", nieuw: "",
};
/** Mag het weg? Zo niet, dan staat hier het antwoord voor de app. `nagekeken`: de merktekens van wat iemand al zag. */
export function oordeel(punten: Punt[], nagekeken: string[] | undefined): { error: string; nakijken: Punt[] } | null {
  const tegen = punten.filter((p) => p.doe === "tegenhouden"), open = nagekeken ? punten.filter((p) => p.doe === "vragen" && !nagekeken.includes(p.id)) : [];
  if (tegen.length) { tel("tegen"); return { error: REDEN[tegen[0].soort], nakijken: [...tegen, ...open] }; }
  if (open.length) { tel("gevraagd"); return { error: "Kijk je bericht nog even na. Open het en kies opnieuw Versturen.", nakijken: open }; }
  if (nagekeken && punten.length) tel("toch");
  return null;
}
