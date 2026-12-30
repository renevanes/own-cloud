// taal: niet vertalen (de taal is die van wie de brief maakt)
/** Betaalverzoeken op papier: per lid één blad, met een QR-code die elke Nederlandse bankapp leest. */
import qrcode from "qrcode";
import { A4, Pdf } from "../facturen/pdf.js";
import { leeftijd, type Vereniging } from "./basis.js";
import { openVan, type Post } from "./contributie.js";
import { heet, type Lid } from "./leden.js";

export interface Verzoek { lid: Lid | null; posten: (Post & { ronde: string })[] }
const WOORDEN = {
  nl: { titel: "Betaalverzoek", herinnering: "Herinnering", best: "Beste", ouder: "ouder van", vraag: "Wil je het bedrag hieronder overmaken?", laat: "Volgens onze administratie is dit nog niet betaald. Wil je het alsnog overmaken? Kruisten onze berichten elkaar, dan hoef je niets te doen.", wat: "Waarvoor", voor: "Betalen voor", bedrag: "Bedrag", samen: "Samen", naar: "Rekening", naam: "Op naam van", kenmerk: "Omschrijving", scan: "Scan met je bankapp", groet: "Met vriendelijke groet,", vragen: "Vragen?", lid: "Lidnummer" },
  en: { titel: "Payment request", herinnering: "Reminder", best: "Dear", ouder: "parent of", vraag: "Could you transfer the amount below?", laat: "According to our records this has not been paid yet. Could you still transfer it? If our messages crossed, there is nothing you need to do.", wat: "For", voor: "Pay before", bedrag: "Amount", samen: "Total", naar: "Account", naam: "Account holder", kenmerk: "Description", scan: "Scan with your banking app", groet: "Kind regards,", vragen: "Questions?", lid: "Member number" },
};
export const taalVan = (t: string) => (t === "en" ? "en" : "nl") as keyof typeof WOORDEN;
const streek = (t: string) => (t === "en" ? "en-GB" : "nl-NL");
export const geldTekst = (c: number, taal: string) => (c / 100).toLocaleString(streek(taal), { style: "currency", currency: "EUR" }).replaceAll("\u00a0", " ");
export const dagTekst = (d: string, taal: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(streek(taal), { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
/** Wat er in een bankapp wordt ingevuld (EPC). De omschrijving noemt elk kenmerk, zodat we de betaling vanzelf herkennen. */
export const omschrijving = (l: Pick<Post, "kenmerk">[]) => l.map((p) => p.kenmerk).join(" ").slice(0, 140);
export const betaalCode = (v: Vereniging, l: Post[]) => { const som = l.reduce((n, p) => n + openVan(p), 0); return v.gegevens.iban && som > 0 && som < 1e11 ? ["BCD", "002", "1", "SCT", "", (v.gegevens.tenaam || v.naam).slice(0, 70), v.gegevens.iban, `EUR${(som / 100).toFixed(2)}`, "", "", omschrijving(l)].join("\n") : null; };

/** De tekst van een betaalverzoek of herinnering, om in een mail of bericht te plakken. */
export function verzoekTekst(v: Vereniging, z: Verzoek, taal: string, nu: string): { onderwerp: string; tekst: string } {
  const t = taalVan(taal), w = WOORDEN[t], laat = z.posten.some((p) => p.verval < nu), g = v.gegevens, som = z.posten.reduce((n, p) => n + openVan(p), 0), l = z.lid, wie = l ? aan(l, w) : z.posten[0].naam;
  return { onderwerp: `${laat ? w.herinnering : w.titel}: ${[...new Set(z.posten.map((p) => p.ronde))].join(", ")}`, tekst: [`${w.best} ${wie},`, laat ? w.laat : w.vraag, z.posten.map((p) => `${p.ronde}${p.termijnen > 1 ? ` (${p.termijn}/${p.termijnen})` : ""}: ${geldTekst(openVan(p), t)}, ${w.voor.toLowerCase()} ${dagTekst(p.verval, t)}`).join("\n"),
    [`${w.bedrag}: ${geldTekst(som, t)}`, g.iban && `${w.naar}: ${g.iban.replace(/(.{4})(?=.)/g, "$1 ")}`, g.iban && `${w.naam}: ${g.tenaam || v.naam}`, `${w.kenmerk}: ${omschrijving(z.posten)}`].filter(Boolean).join("\n"), `${w.groet}\n${v.naam}`].join("\n\n") };
}
/** Alleen wat iemand moet weten om te betalen, om midden in een bericht te zetten. */
export function betaalRegels(v: Vereniging, posten: Verzoek["posten"], taal: string): string {
  const t = taalVan(taal), w = WOORDEN[t], g = v.gegevens, som = posten.reduce((n, p) => n + openVan(p), 0); if (!som) return "";
  return [...posten.map((p) => `${p.ronde}${p.termijnen > 1 ? ` (${p.termijn}/${p.termijnen})` : ""}: ${geldTekst(openVan(p), t)}, ${w.voor.toLowerCase()} ${dagTekst(p.verval, t)}`), posten.length > 1 && `${w.samen}: ${geldTekst(som, t)}`, g.iban && `${w.naar}: ${g.iban.replace(/(.{4})(?=.)/g, "$1 ")}`, g.iban && `${w.naam}: ${g.tenaam || v.naam}`, `${w.kenmerk}: ${omschrijving(posten)}`].filter(Boolean).join("\n");
}
export const viaOuder = (l: Lid) => !!l.ouder && (leeftijd(l.geboren) ?? 0) < 18;
/** Voor een kind gaat het naar de ouder, met de naam van het kind erbij. */
const aan = (l: Lid, w: (typeof WOORDEN)["nl"]) => (viaOuder(l) ? `${l.ouder}, ${w.ouder} ${heet(l)}` : heet(l));
/** Naam en adres boven een brief. */
const adresblok = (l: Lid) => [viaOuder(l) ? l.ouder : heet(l), l.straat, [l.postcode, l.plaats].filter(Boolean).join("  "), l.land];
const L = 56, R = A4.b - 56, ZACHT = "#5c6570", LIJN = "#dfe3e8";
export function brieven(v: Vereniging, lijst: Verzoek[], o: { taal: string; nu: string }): Buffer {
  const t = taalVan(o.taal), w = WOORDEN[t], g = v.gegevens, p = new Pdf({ titel: `${w.titel} ${v.naam}`, maker: v.naam, taal: t });
  for (const z of lijst) {
    p.blad(); const l = z.lid, laat = z.posten.some((x) => x.verval < o.nu), som = z.posten.reduce((n, x) => n + openVan(x), 0); let y = 58;
    p.tekst(v.naam, L, y, { maat: 14, dikte: "vet" }); for (const s of [g.straat, [g.postcode, g.plaats].filter(Boolean).join(" "), g.mail, g.telefoon].filter(Boolean)) { p.tekst(s, R, y, { maat: 8.5, rechts: true, kleur: ZACHT }); y += 12; }
    // Het adres staat waar het venster van een envelop zit.
    y = 150; for (const s of l ? adresblok(l) : [z.posten[0].naam]) if (s) { p.tekst(s, L, y, { maat: 10.5 }); y += 15; }
    y = 250; p.tekst(laat ? w.herinnering : w.titel, L, y, { maat: 18, dikte: "vet" }); p.tekst(dagTekst(o.nu, t), R, y, { maat: 9.5, rechts: true, kleur: ZACHT }); y += 34;
    p.tekst(`${w.best} ${l ? aan(l, w) : z.posten[0].naam},`, L, y, { maat: 10.5 }); y += 22; for (const s of p.regels(laat ? w.laat : w.vraag, R - L, 10.5)) { p.tekst(s, L, y, { maat: 10.5 }); y += 15; } y += 16;
    p.tekst(w.wat, L, y, { maat: 8.5, kleur: ZACHT }); p.tekst(w.voor, 340, y, { maat: 8.5, kleur: ZACHT }); p.tekst(w.bedrag, R, y, { maat: 8.5, rechts: true, kleur: ZACHT }); y += 8; p.vlak(L, y, R - L, 0.7, LIJN); y += 18;
    for (const x of z.posten.slice(0, 14)) { p.tekst(p.regels(`${x.ronde}${x.termijnen > 1 ? ` (${x.termijn}/${x.termijnen})` : ""}`, 270, 10.5)[0] ?? "", L, y, { maat: 10.5 }); p.tekst(dagTekst(x.verval, t), 340, y, { maat: 10.5 }); p.tekst(geldTekst(openVan(x), t), R, y, { maat: 10.5, rechts: true }); y += 18; }
    if (z.posten.length > 1) { p.vlak(L, y - 8, R - L, 0.7, LIJN); y += 10; p.tekst(w.samen, L, y, { maat: 11.5, dikte: "vet" }); p.tekst(geldTekst(som, t), R, y, { maat: 11.5, dikte: "vet", rechts: true }); y += 18; }
    y += 22; const code = betaalCode(v, z.posten), boven = y;
    for (const [k, s] of [[w.bedrag, geldTekst(som, t)], [w.naar, g.iban.replace(/(.{4})(?=.)/g, "$1 ")], [w.naam, g.iban ? g.tenaam || v.naam : ""], [w.kenmerk, omschrijving(z.posten)], [w.lid, l ? String(l.nummer) : ""]]) if (s) { p.tekst(k, L, y, { maat: 10, kleur: ZACHT }); for (const r of p.regels(s, 210, 10, "vet")) { p.tekst(r, L + 95, y, { maat: 10, dikte: "vet" }); y += 15; } y += 3; }
    if (code) { const q = qrcode.create(code, { errorCorrectionLevel: "M" }).modules, maat = 110; p.blokjes(R - maat, boven - 10, maat, q.size, (r, k) => !!q.get(r, k)); p.tekst(w.scan, R, boven + maat + 4, { maat: 8, rechts: true, kleur: ZACHT }); y = Math.max(y, boven + maat + 14); }
    y += 24; p.tekst(w.groet, L, y, { maat: 10.5 }); p.tekst(v.naam, L, y + 15, { maat: 10.5 }); if (g.mail) p.tekst(`${w.vragen} ${g.mail}`, L, A4.h - 48, { maat: 8.5, kleur: ZACHT });
  }
  return p.klaar();
}

/** Een bericht aan leden als brief: per lid zoveel bladen als nodig, met het adres voor een envelop met een venster. */
export function ledenbrieven(v: Vereniging, lijst: { lid: Lid; onderwerp: string; tekst: string }[], o: { taal: string; nu: string }): Buffer {
  const t = taalVan(o.taal), g = v.gegevens, p = new Pdf({ titel: v.naam, maker: v.naam, taal: t });
  for (const b of lijst) {
    p.blad(); let y = 58; p.tekst(v.naam, L, y, { maat: 14, dikte: "vet" }); for (const s of [g.straat, [g.postcode, g.plaats].filter(Boolean).join(" "), g.mail, g.telefoon].filter(Boolean)) { p.tekst(s, R, y, { maat: 8.5, rechts: true, kleur: ZACHT }); y += 12; }
    y = 150; for (const s of adresblok(b.lid)) if (s) { p.tekst(s, L, y, { maat: 10.5 }); y += 15; }
    y = 250; p.tekst(dagTekst(o.nu, t), R, y, { maat: 9.5, rechts: true, kleur: ZACHT }); for (const s of p.regels(b.onderwerp, R - L - 120, 14, "vet")) { p.tekst(s, L, y, { maat: 14, dikte: "vet" }); y += 19; } y += 12;
    for (const alinea of b.tekst.split("\n")) { for (const s of alinea.trim() ? p.regels(alinea, R - L, 10.5) : [""]) { if (y > A4.h - 60) { p.blad(); y = 66; } if (s) p.tekst(s, L, y, { maat: 10.5 }); y += s ? 15 : 9; } }
  }
  return p.klaar();
}
