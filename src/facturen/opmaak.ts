// taal: niet vertalen (de taal van een factuur is die van de klant)
/** De factuur op papier: één opmaak, met jouw logo en kleur, in de taal van je klant. */
import qrcode from "qrcode";
import { A4, Pdf } from "./pdf.js";
import { betaalCode, BTW, HEEL, ibanTekst, regelBedragen, stukprijs, telOp, type Bedrijf, type Btw, type Eenheid, type Stuk } from "./rekenen.js";

/** De taal van de factuur is die van je klant en niet die van jouw scherm; daarom staan deze woorden hier en niet in taal/. */
const WOORDEN = {
  nl: {
    factuur: "Factuur", credit: "Creditfactuur", offerte: "Offerte", bestelling: "Bestelling", eigenNr: "Nummer", offerteNr: "Offertenummer", offerteDag: "Datum", geldig: "Geldig tot en met", akkoord: (d: string) => `Deze offerte is geldig tot en met ${d}. Laat me weten of je akkoord gaat.`, concept: "Concept", nummer: "Factuurnummer", datum: "Factuurdatum", vervalt: "Uiterlijk betalen", geleverd: "Geleverd", kenmerk: "Jouw kenmerk", klant: "Klantnummer", klantBtw: "Btw-nummer klant", bij: "Bij factuur",
    wat: "Omschrijving", aantal: "Aantal", prijs: "Prijs", btw: "Btw", met: "met btw", bedrag: "Bedrag", excl: "Totaal zonder btw", over: "over", incl: "Totaal", kvk: "KVK", btwNr: "Btw", tot: "tot en met", blad: "Bladzijde", van: "van", tav: "T.a.v.",
    betaal: (b: string, d: string, i: string, n: string, naam: string) => `Maak ${b} uiterlijk ${d} over op ${i} op naam van ${naam}, met nummer ${n} erbij.`, scan: "Scan met je bankapp", terug: (b: string) => `Je krijgt ${b} terug of mag dit bedrag verrekenen.`,
    eenheid: { uur: "uur", km: "km", dag: "dag", maand: "mnd", stuk: "" } as Record<Eenheid, string>,
    soort: { hoog: "21%", laag: "9%", nul: "0%", verlegd: "verlegd", eu: "0%", export: "0%", vrij: "vrij" } as Record<Btw, string>,
    reden: { verlegd: "Btw verlegd", eu: "Intracommunautaire levering, 0% btw", export: "Uitvoer buiten de Europese Unie, 0% btw", vrij: "Vrijgesteld van btw" } as Partial<Record<Btw, string>>, kor: "Factuur vrijgesteld van OB o.g.v. artikel 25 Wet OB",
  },
  en: {
    factuur: "Invoice", credit: "Credit note", offerte: "Quote", bestelling: "Order", eigenNr: "Number", offerteNr: "Quote number", offerteDag: "Date", geldig: "Valid until", akkoord: (d: string) => `This quote is valid until ${d}. Please let me know if you agree.`, concept: "Draft", nummer: "Invoice number", datum: "Invoice date", vervalt: "Due date", geleverd: "Delivered", kenmerk: "Your reference", klant: "Customer number", klantBtw: "Customer VAT ID", bij: "For invoice",
    wat: "Description", aantal: "Quantity", prijs: "Price", btw: "VAT", met: "including VAT", bedrag: "Amount", excl: "Total excluding VAT", over: "on", incl: "Total", kvk: "Chamber of Commerce", btwNr: "VAT ID", tot: "to", blad: "Page", van: "of", tav: "Attn.",
    betaal: (b: string, d: string, i: string, n: string, naam: string) => `Please transfer ${b} by ${d} to ${i} in the name of ${naam}, quoting number ${n}.`, scan: "Scan with your banking app", terug: (b: string) => `You will receive ${b} back, or you may offset this amount.`,
    eenheid: { uur: "hrs", km: "km", dag: "days", maand: "months", stuk: "" } as Record<Eenheid, string>,
    soort: { hoog: "21%", laag: "9%", nul: "0%", verlegd: "reversed", eu: "0%", export: "0%", vrij: "exempt" } as Record<Btw, string>,
    reden: { verlegd: "VAT reverse charged", eu: "Intra-Community supply, 0% VAT", export: "Export outside the European Union, 0% VAT", vrij: "Exempt from VAT" } as Partial<Record<Btw, string>>, kor: "Exempt from VAT under Article 25 of the Dutch VAT Act (factuur vrijgesteld van OB o.g.v. artikel 25 Wet OB)",
  },
};
export const redenVan = (s: Stuk, soort: Btw) => (soort === "vrij" && s.bedrijf.kor ? WOORDEN[s.taal].kor : WOORDEN[s.taal].reden[soort] ?? "");
export const naamVan = (s: Stuk) => `${WOORDEN[s.taal][s.soort]} ${s.nummer ?? WOORDEN[s.taal].concept.toLowerCase()}`;

/** Een begin voor de mail aan je klant; je leest hem na voordat je hem verstuurt. `link`: waar je klant op een offerte kan antwoorden of een factuur kan betalen. */
export function mailVan(s: Stuk, link = "") {
  const en = s.taal === "en", t = telOp(s.regels, s.bedrijf.kor), streek = en ? "en-GB" : "nl-NL", geld = (t.incl / 100).toLocaleString(streek, { style: "currency", currency: "EUR" }).replace(/\u00a0/g, " "), dag = new Date(`${s.vervalt}T12:00:00Z`).toLocaleDateString(streek, { day: "numeric", month: "long", timeZone: "UTC" }), wie = s.aan.tav || s.aan.naam;
  const antwoord = link ? (en ? ` You can view it and respond here: ${link}` : ` Je kunt hem hier bekijken en antwoorden: ${link}`) : en ? " Could you let me know if you agree?" : " Wil je me laten weten of je akkoord gaat?";
  const betaal = !link ? "" : en ? `\n\nPay online: ${link}` : `\n\nOnline betalen: ${link}`;
  const tekst = s.soort === "offerte" ? (en ? `Please find attached quote ${s.nummer} for ${geld}, valid until ${dag}.` : `In de bijlage vind je offerte ${s.nummer} van ${geld}, geldig tot en met ${dag}.`) + antwoord
    : s.soort === "credit" ? (en ? `Please find attached credit note ${s.nummer} for ${geld}.` : `In de bijlage vind je creditfactuur ${s.nummer} van ${geld}.`)
    : (en ? `Please find attached invoice ${s.nummer} for ${geld}. Could you pay it by ${dag}?` : `In de bijlage vind je factuur ${s.nummer} van ${geld}. Wil je die uiterlijk ${dag} betalen?`) + betaal;
  return { aan: s.aan.mail, onderwerp: `${naamVan(s)}, ${s.bedrijf.naam}`, tekst: en ? `Dear ${wie},\n\n${tekst}\n\nKind regards,\n${s.bedrijf.naam}` : `Beste ${wie},\n\n${tekst}\n\nGroet,\n${s.bedrijf.naam}` };
}

/** Een herinnering, telkens iets dringender. Wij rekenen geen kosten of rente; dat is aan jou. */
export function herinneringVan(s: Stuk, open: number, eerder: number, link = "") {
  const en = s.taal === "en", streek = en ? "en-GB" : "nl-NL", geld = (open / 100).toLocaleString(streek, { style: "currency", currency: "EUR" }).replace(/\u00a0/g, " "), dag = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(streek, { day: "numeric", month: "long", timeZone: "UTC" }), wie = s.aan.tav || s.aan.naam, iban = ibanTekst(s.bedrijf.iban);
  const nl = [`Misschien is het je ontgaan: factuur ${s.nummer} van ${dag(s.datum)} staat nog open. Wil je ${geld} overmaken naar ${iban}?`, `Ik stuurde je al een herinnering voor factuur ${s.nummer}, die op ${dag(s.vervalt)} betaald moest zijn. Wil je ${geld} binnen zeven dagen overmaken naar ${iban}?`, `Factuur ${s.nummer} is ook na mijn eerdere herinneringen nog niet betaald. Dit is de laatste herinnering. Maak ${geld} binnen veertien dagen over naar ${iban}.`][Math.min(eerder, 2)];
  const eng = [`This may have slipped your mind: invoice ${s.nummer} of ${dag(s.datum)} is still open. Could you transfer ${geld} to ${iban}?`, `I already sent you a reminder about invoice ${s.nummer}, which was due on ${dag(s.vervalt)}. Could you transfer ${geld} to ${iban} within seven days?`, `Invoice ${s.nummer} is still unpaid after my earlier reminders. This is the final reminder. Please transfer ${geld} to ${iban} within fourteen days.`][Math.min(eerder, 2)];
  const online = !link ? "" : en ? `Pay online: ${link}\n\n` : `Online betalen: ${link}\n\n`, slot = en ? "Have you already paid? Then you can ignore this message. The invoice is attached again." : "Heb je al betaald? Dan hoef je niets te doen. De factuur zit er nog eens bij.";
  return { aan: s.aan.mail, onderwerp: `${en ? "Reminder" : "Herinnering"}: ${naamVan(s)}, ${s.bedrijf.naam}`, tekst: en ? `Dear ${wie},\n\n${eng}\n\n${online}${slot}\n\nKind regards,\n${s.bedrijf.naam}` : `Beste ${wie},\n\n${nl}\n\n${online}${slot}\n\nGroet,\n${s.bedrijf.naam}` };
}

const ZACHT = "#5c6570", LIJN = "#dfe3e8", L = 56, R = A4.b - 56, B = R - L, ONDER = A4.h - 84;

export function maakPdf(s: Stuk, logo?: { jpeg: Buffer; breed: number; hoog: number }): Buffer {
  const w = WOORDEN[s.taal], streek = s.taal === "en" ? "en-GB" : "nl-NL", b = s.bedrijf, t = telOp(s.regels, b.kor), min = s.soort === "credit" ? -1 : 1;
  const geld = (c: number) => (min * c / 100 || 0).toLocaleString(streek, { style: "currency", currency: "EUR" }).replace(/\u00a0/g, " ");
  const dag = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString(streek, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  // 1,33 uur maal € 90 lijkt niet te kloppen met € 120; 1:20 wel.
  const aantal = (r: Stuk["regels"][number]) => (r.eenheid === "uur" && r.aantal % 100 ? `${r.aantal < 0 ? "-" : ""}${Math.floor(Math.round(Math.abs(r.aantal) * 60 / HEEL) / 60)}:${String(Math.round(Math.abs(r.aantal) * 60 / HEEL) % 60).padStart(2, "0")}` : (r.aantal / HEEL).toLocaleString(streek, { maximumFractionDigits: 2 }));
  const land = (c: string) => new Intl.DisplayNames([streek], { type: "region" }).of(c) ?? c;
  const p = new Pdf({ titel: naamVan(s), maker: b.naam, taal: s.taal, beeld: logo });
  p.blad();

  // Wie: links je logo of naam, rechts je gegevens.
  if (logo) { const f = Math.min(170 / logo.breed, 60 / logo.hoog); p.beeld(L, 48, logo.breed * f, logo.hoog * f); }
  else p.regels(b.naam, 260, 18, "vet").slice(0, 2).forEach((x, i) => p.tekst(x, L, 66 + i * 22, { maat: 18, dikte: "vet", kleur: b.kleur }));
  const mijn = [b.naam, b.straat, `${b.postcode} ${b.plaats}`.trim(), b.land === "NL" ? "" : land(b.land), b.mail, b.telefoon, b.site].filter(Boolean);
  mijn.forEach((x, i) => p.tekst(x, R, 58 + i * 12.5, { maat: 8.5, rechts: true, dikte: i ? "gewoon" : "vet", kleur: i ? ZACHT : undefined }));

  // Aan wie: op de plek waar het venster van een envelop zit.
  const a = s.aan, hier = [a.naam, a.tav && `${w.tav} ${a.tav}`, a.straat, `${a.postcode} ${a.plaats}`.trim(), a.land === b.land ? "" : land(a.land)].filter(Boolean);
  let y = 172; for (const x of hier.flatMap((r) => p.regels(r, 260, 10.5))) { p.tekst(x, L, y, { maat: 10.5 }); y += 14.5; }

  y = Math.max(y + 26, 272);
  p.tekst(s.nummer ? w[s.soort] : `${w[s.soort]} (${w.concept.toLowerCase()})`, L, y, { maat: 22, dikte: "vet", kleur: b.kleur }); y += 26;
  const los = s.soort === "bestelling", offerte = s.soort === "offerte", feiten = [[los ? w.eigenNr : offerte ? w.offerteNr : w.nummer, s.nummer ?? w.concept], [los || offerte ? w.offerteDag : w.datum, dag(s.datum)], los ? ["", ""] : offerte ? [w.geldig, dag(s.vervalt)] : s.creditVan ? [w.bij, `${s.creditVan.nummer}, ${dag(s.creditVan.datum)}`] : [w.vervalt, dag(s.vervalt)],
    [w.geleverd, los || offerte ? "" : s.van && s.tot && s.van !== s.tot ? `${dag(s.van)} ${w.tot} ${dag(s.tot)}` : dag(s.tot ?? s.datum)], [w.kenmerk, s.kenmerk], [w.klant, a.nummer], [w.klantBtw, a.btw]].filter(([, v]) => v);
  // Twee aan twee naast elkaar, een lange waarde krijgt de rest van de regel.
  for (let i = 0; i < feiten.length; i++) {
    const [k, v] = feiten[i], kolom = i % 2, x = L + kolom * (B / 2 + 8), r = p.regels(v, B / 2 - 108, 9.5);
    p.tekst(k, x, y, { kleur: ZACHT }); r.slice(0, 3).forEach((z, n) => p.tekst(z, x + 98, y + n * 12.5));
    if (kolom || i === feiten.length - 1) { const vorige = kolom ? Math.min(3, p.regels(feiten[i - 1][1], B / 2 - 108, 9.5).length) : 1; y += 16 + 12.5 * (Math.max(Math.min(3, r.length), vorige) - 1); }
  }

  // Wat: de kop komt op elke bladzijde terug.
  const K = { aantal: R - 214, prijs: R - 142, btw: R - 90 }, breed = K.aantal - 62 - L;
  const kop = () => { p.tekst(w.wat, L, y, { maat: 8.5, kleur: ZACHT }); for (const [x, z] of [[K.aantal, w.aantal], [K.prijs, w.prijs], [K.btw, w.btw], [R, w.bedrag]] as [number, string][]) p.tekst(z, x, y, { maat: 8.5, kleur: ZACHT, rechts: true }); y += 7; p.vlak(L, y, B, 0.8, b.kleur); y += 15; };
  const nieuw = (nodig: number, metKop = false) => { if (y + nodig <= ONDER) return; p.blad(); y = 72; if (metKop) kop(); };
  y += 18; kop();
  const bedragen = regelBedragen(s.regels, b.kor), prijs = (c: number) => (c / 100).toLocaleString(streek, { style: "currency", currency: "EUR", maximumFractionDigits: 4 }).replace(/\u00a0/g, " ");
  for (const [i, r] of s.regels.entries()) {
    // Op een factuur hoort de prijs zonder btw. Sprak je hem met btw af, dan staat die er ook bij.
    const stukken = [...p.regels(r.tekst, breed), ...(r.met !== undefined && !b.kor && BTW[r.btw].pct ? [`${prijs(r.met)} ${w.met}`] : [])], n = aantal(r);
    nieuw(Math.min(stukken.length, 4) * 12.5 + 8, true);
    p.tekst([n, w.eenheid[r.eenheid]].filter(Boolean).join(" "), K.aantal, y, { rechts: true }); p.tekst(prijs(stukprijs(r, b.kor)), K.prijs, y, { rechts: true });
    p.tekst(b.kor ? "" : w.soort[r.btw], K.btw, y, { rechts: true }); p.tekst(geld(bedragen[i]), R, y, { rechts: true });
    for (const z of stukken) { nieuw(4, true); p.tekst(z, L, y); y += 12.5; }
    p.vlak(L, y - 3, B, 0.5, LIJN); y += 11;
  }

  // Hoeveel.
  const redenen = [...new Set(t.per.map((x) => redenVan(s, x.soort)).filter(Boolean))], X = R - 230;
  nieuw(30 + (b.kor ? 0 : 1 + t.per.length) * 15 + redenen.length * 13);
  y += 4;
  const som = (l: string, v: string, vet = false) => { p.tekst(l, X, y, { dikte: vet ? "vet" : "gewoon", maat: vet ? 11.5 : 9.5, kleur: vet ? undefined : ZACHT }); p.tekst(v, R, y, { rechts: true, dikte: vet ? "vet" : "gewoon", maat: vet ? 11.5 : 9.5 }); y += 15; };
  if (!b.kor) { som(w.excl, geld(t.excl)); for (const x of t.per) if (BTW[x.soort].cat !== "E") som(`${w.btw} ${w.soort[x.soort]} ${w.over} ${geld(x.grondslag)}`, geld(x.btw)); }
  p.vlak(X, y - 8, R - X, 0.8, b.kleur); y += 8; som(w.incl, geld(t.incl), true);
  for (const z of redenen.flatMap((x) => p.regels(x, B))) { nieuw(13); p.tekst(z, L, y, { kleur: ZACHT }); y += 13; }

  if (s.tekst) { y += 10; for (const z of p.regels(s.tekst, B)) { nieuw(13); p.tekst(z, L, y); y += 13; } }

  // Betalen.
  const code = betaalCode(s, t.incl), betaal = los ? "" : offerte ? w.akkoord(dag(s.vervalt)) : s.soort === "credit" ? w.terug(geld(-t.incl)) : t.incl > 0 && b.iban ? w.betaal(geld(t.incl), dag(s.vervalt), ibanTekst(b.iban), s.nummer ?? w.concept.toLowerCase(), b.tenaamstelling || b.naam) : "";
  if (betaal) {
    const maat = code ? 82 : 0, z = p.regels(betaal, B - (maat ? maat + 20 : 0), 10);
    nieuw(Math.max(maat + 14, z.length * 14) + 18); y += 18; const boven = y - 10;
    z.forEach((x, i) => p.tekst(x, L, y + i * 14, { maat: 10 }));
    if (code) { const q = qrcode.create(code, { errorCorrectionLevel: "M" }).modules; p.blokjes(R - maat, boven, maat, q.size, (r, k) => !!q.get(r, k)); p.tekst(w.scan, R, boven + maat + 11, { maat: 7.5, kleur: ZACHT, rechts: true }); }
  }

  const voet = [[b.kvk && `${w.kvk} ${b.kvk}`, b.btw && `${w.btwNr} ${b.btw}`, b.iban && `IBAN ${ibanTekst(b.iban)}`].filter(Boolean).join("   "), ...p.regels(b.voet, B - 70, 8).slice(0, 2)].filter(Boolean);
  for (let i = 1; i <= p.aantal; i++) {
    voet.forEach((x, n) => p.tekst(x, L, A4.h - 46 + n * 11, { maat: 8, kleur: ZACHT, blad: i }));
    if (p.aantal > 1) p.tekst(`${w.blad} ${i} ${w.van} ${p.aantal}`, R, A4.h - 46, { maat: 8, kleur: ZACHT, rechts: true, blad: i });
  }
  return p.klaar();
}

/** Hoe een regel heet als je zelf niets opschreef. */
export const WERK = { nl: "Werkzaamheden", en: "Services", reis: { nl: "Reiskosten", en: "Travel expenses" }, reistijd: { nl: "Reistijd", en: "Travel time" }, oud: { nl: "Zoals op factuur #", en: "As on invoice #" } };
export const LEEG: Bedrijf = { naam: "", straat: "", postcode: "", plaats: "", land: "NL", kvk: "", btw: "", iban: "", tenaamstelling: "", mail: "", telefoon: "", site: "", kor: false, dagen: 30, standaardBtw: "hoog", samen: "tekst", kleur: "#1f5fbf", logo: null, voet: "", reeks: "{jaar}-", cijfers: 4, begin: 1, beginReeks: "" };
/** Voor het voorbeeld bij je bedrijfsgegevens. */
export const PROEF: Stuk = {
  soort: "factuur", nummer: "2027-0001", datum: "2027-01-04", vervalt: "2027-02-03", van: null, tot: "2027-01-04", kenmerk: "", tekst: "", taal: "nl", bedrijf: LEEG, creditVan: null, definitief: null,
  regels: [{ tekst: "Advies en uitwerking", aantal: 12_5000, eenheid: "uur", prijs: 8500, btw: "hoog" }, { tekst: "Reiskosten", aantal: 84_0000, eenheid: "km", prijs: 25, btw: "hoog" }],
  aan: { naam: "Voorbeeldklant", tav: "", straat: "Dorpsstraat 1", postcode: "1234 AB", plaats: "Utrecht", land: "NL", mail: "", kvk: "", btw: "", nummer: "" },
};
