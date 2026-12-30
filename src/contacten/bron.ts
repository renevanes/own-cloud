/**
 * Waar een contact vandaan komt als het van een telefoon is opgehaald (telefoon.ts). Los daarvan, omdat ook het verwijderen, terugzetten
 * en samenvoegen van contacten de koppeling mee moet nemen: anders komt een contact na een wijziging op de telefoon dubbel terug.
 */
import { db } from "../db.js";
import { registreerVertrek } from "../vertrek/index.js";
import type { Adres, Details } from "./kaart.js";

/** Wat de telefoon van een contact weet. `foto` is een vingerafdruk van de foto daar, `hier` die van de foto die wij op de kaart zetten. */
export interface VanTelefoon { naam: string; details: Details; foto: string; hier: string }

registreerVertrek({ id: "contact-bron", naam: "Contacten van je telefoon", eigen: true, tabellen: ["contact_bron"] });

export const woorden = (naam: string) => naam.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** "Vries, Anna de" en "Anna de Vries" zijn dezelfde naam. */
export const naamSleutel = (naam: string) => woorden(naam).sort().join(" ");
export const mailSleutel = (s: string) => s.trim().toLowerCase();
/** De laatste negen cijfers: 0612345678, +31 6 12345678 en 0031612345678 zijn één nummer. Korte nummers alleen als ze gelijk zijn. */
export const belSleutel = (s: string) => { const c = s.replace(/\D/g, ""); return c.length < 9 ? c : c.slice(-9); };
export const adresSleutel = (a: Adres) => woorden([a.straat, a.postbus, a.postcode, a.plaats].join(" ")).join("");

/** Het contact kreeg een ander nummer: teruggezet na verwijderen, of opgegaan in een ander (`samen`; dan is dat terug te draaien). */
export function bronNaar(me: number, van: string, naar: string, samen = false) {
  db.prepare("UPDATE contact_bron SET contact_id=?, was=? WHERE user_id=? AND contact_id=?").run(naar, samen ? van : null, me, van);
}
/**
 * Samenvoegen ongedaan gemaakt: wat bij het oude contact hoorde, hoort nu bij het nieuwe. Wat er intussen van de telefoon kwam staat niet op
 * de oude kaart. Zonder vingerafdruk (`hash`) vult de volgende ronde dat weer aan.
 */
export function bronTerug(me: number, samen: string, was: string, naar: string) {
  db.prepare("UPDATE contact_bron SET contact_id=?, was=NULL WHERE user_id=? AND contact_id=? AND was=?").run(naar, me, samen, was);
  db.prepare("UPDATE contact_bron SET hash='' WHERE user_id=? AND contact_id IN (?,?)").run(me, samen, naar);
}

/** Staat alles van dit contact ook op de telefoon? Een notitie of adres dat daar ontbreekt, zou anders nergens op de telefoon te zien zijn. */
function heelDaar(c: Details, daar: Details[]): boolean {
  const lijst = <T>(hier: T[], van: (d: Details) => T[], sleutel: (t: T) => string) => { const er = new Set(daar.flatMap(van).map(sleutel)); return hier.every((x) => er.has(sleutel(x))); };
  const vlak = (s: string) => s.replace(/\s+/g, " ").trim(), tekst = (veld: "verjaardag" | "bedrijf" | "notitie") => !c[veld] || daar.some((d) => vlak(d[veld]) === vlak(c[veld]));
  return lijst(c.emails, (d) => d.emails, (e) => mailSleutel(e.waarde)) && lijst(c.phones, (d) => d.phones, (p) => belSleutel(p.waarde)) && lijst(c.adressen, (d) => d.adressen, adresSleutel)
    && tekst("verjaardag") && tekst("bedrijf") && tekst("notitie");
}

/**
 * Welke van deze contacten al op die telefoon staan, onder bijvoorbeeld Google. De app zet ze dan niet nog eens onder Eigen Cloud. Staat
 * er in de cloud iets anders dan daar, dan hoort het er wel bij. Een app van voor 30-12-2026 zette alleen het eerste mailadres en nummer op de
 * telefoon, en vergelijkt dus ook alleen die; een nieuwere vraagt om `alles`.
 */
export function opTelefoon(me: number, toestel: string, alles = false): (c: { id: string; name: string; email: string; phone: string; details: Details }) => boolean {
  const per = new Map<string, VanTelefoon[]>();
  for (const r of db.prepare("SELECT contact_id, gegevens FROM contact_bron WHERE user_id=? AND toestel=? AND actief=1").all(me, toestel) as { contact_id: string; gegevens: string }[])
    per.set(r.contact_id, [...(per.get(r.contact_id) ?? []), JSON.parse(r.gegevens) as VanTelefoon]);
  return (c) => {
    const daar = per.get(c.id); if (!daar) return false;
    return daar.some((d) => naamSleutel(d.naam) === naamSleutel(c.name)) && (!c.email || daar.some((d) => d.details.emails.some((e) => mailSleutel(e.waarde) === mailSleutel(c.email))))
      && (!c.phone || daar.some((d) => d.details.phones.some((p) => belSleutel(p.waarde) === belSleutel(c.phone))))
      && (!alles || heelDaar(c.details, daar.map((d) => d.details)));
  };
}
/** Haalt een telefoon de contacten uit Google op? Dan hoeft niemand dat nog af te vinken (src/overzetten.ts). */
export const googleLoopt = (me: number) => !!db.prepare("SELECT 1 FROM contact_bron WHERE user_id=? AND actief=1 AND rekening LIKE 'com.google|%' LIMIT 1").get(me);
