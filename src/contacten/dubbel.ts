import crypto from "node:crypto";
import type { FastifyInstance } from "fastify";
import { db, getSetting, setSetting } from "../db.js";
import { requireAuth, uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { parseVCard } from "../dav.js";
import { detailsVan, maakKaart, metDetails, regelsVan, type Details, type Waarde } from "./kaart.js";

/**
 * Dubbele contacten vinden en samenvoegen. Een voorstel komt er alleen als de naam hetzelfde is, of als een mailadres of nummer
 * hetzelfde is én de namen op elkaar lijken: een gezin deelt vaak één nummer, en dat zijn wel verschillende mensen.
 */
interface Rij { id: string; name: string; email: string; phone: string; vcard: string; revision: number }
const bad = (message: string, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const woorden = (naam: string) => naam.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** "Vries, Anna de" en "Anna de Vries" zijn dezelfde naam. */
const naamSleutel = (naam: string) => woorden(naam).sort().join(" ");
const mailSleutel = (s: string) => s.trim().toLowerCase();
/** De laatste negen cijfers: 0612345678, +31 6 12345678 en 0031612345678 zijn één nummer. Korte nummers alleen als ze gelijk zijn. */
const belSleutel = (s: string) => { const c = s.replace(/\D/g, ""); return c.length < 9 ? c : c.slice(-9); };
const zelfdeKant = (a: string, b: string) => {
  const x = woorden(a), y = woorden(b), [kort, lang] = x.length <= y.length ? [x, y] : [y, x];
  // Een kaart zonder echte naam heet naar zijn nummer of adres; die hoort bij wie dat heeft.
  if (/^[\d\s()+-]+$|@/.test(a) || /^[\d\s()+-]+$|@/.test(b)) return true;
  return !!kort.length && kort.every((w) => lang.includes(w));
};
const paar = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const apartNaam = (me: number) => `contacten_apart:${me}`;
const apart = (me: number) => new Set(JSON.parse(getSetting(apartNaam(me)) ?? "[]") as string[]);
const vanMij = (me: number) => db.prepare("SELECT id,name,email,phone,vcard,revision FROM contacts WHERE user_id=? ORDER BY name COLLATE NOCASE, id").all(me) as Rij[];

export function dubbelen(me: number) {
  const rijen = vanMij(me).map((r) => ({ ...r, d: detailsVan(r.vcard) })), los = apart(me), groep = new Map(rijen.map((r) => [r.id, r.id]));
  const top = (id: string): string => { while (groep.get(id) !== id) id = groep.get(id)!; return id; };
  const bij = (a: (typeof rijen)[number], b: (typeof rijen)[number]) => {
    if (los.has(paar(a.id, b.id)) || a.d.verjaardag && b.d.verjaardag && a.d.verjaardag.slice(-5) !== b.d.verjaardag.slice(-5)) return;
    groep.set(top(b.id), top(a.id));
  };
  const zoek = (sleutels: (r: (typeof rijen)[number]) => string[], ook: (a: Rij, b: Rij) => boolean) => {
    const per = new Map<string, typeof rijen>();
    for (const r of rijen) for (const s of new Set(sleutels(r))) if (s) per.set(s, [...(per.get(s) ?? []), r]);
    for (const zelfde of per.values()) if (zelfde.length > 1 && zelfde.length <= 50) for (let i = 1; i < zelfde.length; i++) for (let j = 0; j < i; j++) if (ook(zelfde[j], zelfde[i])) bij(zelfde[j], zelfde[i]);
  };
  zoek((r) => [naamSleutel(r.name)], () => true);
  zoek((r) => r.d.emails.map((e) => mailSleutel(e.waarde)), (a, b) => zelfdeKant(a.name, b.name));
  zoek((r) => r.d.phones.map((p) => belSleutel(p.waarde)), (a, b) => zelfdeKant(a.name, b.name));
  const groepen = new Map<string, typeof rijen>();
  for (const r of rijen) { const t = top(r.id); groepen.set(t, [...(groepen.get(t) ?? []), r]); }
  // Het contact met de meeste gegevens blijft; de rest gaat erin op.
  const inhoud = (d: Details) => d.emails.length + d.phones.length + d.adressen.length + Number(!!d.verjaardag) + Number(!!d.bedrijf) + Number(!!d.notitie);
  return [...groepen.values()].filter((g) => g.length > 1).map((g) => g.sort((a, b) => Number(/^[\d\s()+-]+$|@/.test(a.name)) - Number(/^[\d\s()+-]+$|@/.test(b.name)) || inhoud(b.d) - inhoud(a.d) || b.name.length - a.name.length)
    .map(({ id, name, revision, d }) => ({ id, name, revision, emails: d.emails.map((e) => e.waarde), phones: d.phones.map((p) => p.waarde) })));
}

const uniek = <T>(alle: T[], sleutel: (t: T) => string) => { const gezien = new Set<string>(); return alle.filter((t) => !gezien.has(sleutel(t)) && gezien.add(sleutel(t))); };
/** Alles van de andere kaarten erbij op de eerste. Van een adres of nummer dat er al staat komt geen tweede. */
export function voegKaarten(kaarten: string[]): string {
  const d = kaarten.map(detailsVan), eerste = (f: (x: Details) => string) => d.map(f).find(Boolean) ?? "";
  const samen: Details = {
    emails: uniek(d.flatMap((x) => x.emails), (w: Waarde) => mailSleutel(w.waarde)), phones: uniek(d.flatMap((x) => x.phones), (w: Waarde) => belSleutel(w.waarde)),
    adressen: uniek(d.flatMap((x) => x.adressen), (a) => woorden([a.straat, a.postcode, a.plaats].join(" ")).join("")),
    verjaardag: d.map((x) => x.verjaardag).find((v) => v && !v.startsWith("--")) ?? eerste((x) => x.verjaardag), bedrijf: eerste((x) => x.bedrijf),
    notitie: uniek(d.map((x) => x.notitie.trim()).filter(Boolean), (n) => n).join("\n\n"),
    groepen: uniek(d.flatMap((x) => x.groepen), (g) => g.toLowerCase()),
  };
  const regels = regelsVan(metDetails(kaarten[0], samen)), ZELF = new Set(["", "BEGIN", "END", "VERSION", "UID", "FN", "N", "REV", "PRODID", "EMAIL", "TEL", "ADR", "BDAY", "ORG", "NOTE", "CATEGORIES", "X-ABLABEL", "X-ABADR"]);
  const heeft = new Set(regels.map((r) => `${r.naam}:${r.waarde}`)), namen = new Set(regels.map((r) => r.naam)), erbij: { rauw: string }[] = [];
  for (const kaart of kaarten.slice(1)) for (const r of regelsVan(kaart)) {
    if (ZELF.has(r.naam) || heeft.has(`${r.naam}:${r.waarde}`) || ["PHOTO", "GENDER", "KIND"].includes(r.naam) && namen.has(r.naam)) continue;
    heeft.add(`${r.naam}:${r.waarde}`); namen.add(r.naam); erbij.push({ rauw: `${r.naam}${r.params}:${r.waarde}` });
  }
  return maakKaart([...regels.filter((r) => r.naam !== "END"), ...erbij, { rauw: "END:VCARD" }]);
}

const bewaar = (me: number, id: string, vcard: string) => {
  const c = parseVCard(vcard);
  db.prepare("UPDATE contacts SET name=?,email=?,phone=?,vcard=?,revision=revision+1,updated=? WHERE id=? AND user_id=?").run(c.name, c.email, c.phone, c.data, Date.now(), id, me);
};

const contactId = string(100), KAART = 256 * 1024;
export function dubbelRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req) => { const why = runtime.featuresBlocked(); if (why && req.method !== "GET") throw bad(why, 503); });
  app.get("/api/contact-dubbel", async (req) => ({ groepen: dubbelen(uid(req)) }));
  /** Het eerste contact blijft. `terug` is wat het scherm nodig heeft om het ongedaan te maken. */
  app.post<{ Body: { ids: string[] } }>("/api/contact-dubbel/samen", { schema: { body: object({ ids: { ...list(contactId, 50), minItems: 2 } }, ["ids"]) } }, async (req) => {
    const me = uid(req), alle = new Map(vanMij(me).map((r) => [r.id, r])), rijen = [...new Set(req.body.ids)].map((id) => alle.get(id));
    if (rijen.length < 2 || rijen.some((r) => !r)) throw bad("Deze contacten zijn intussen gewijzigd. Open de lijst opnieuw.", 409);
    const kaarten = (rijen as Rij[]).map((r) => r.vcard), samen = voegKaarten(kaarten);
    if (samen.length > KAART) throw bad("Samen worden deze contacten te groot");
    db.transaction(() => {
      bewaar(me, rijen[0]!.id, samen);
      for (const r of rijen.slice(1)) db.prepare("DELETE FROM contacts WHERE id=? AND user_id=?").run(r!.id, me);
    })();
    return { ok: true, id: rijen[0]!.id, terug: { id: rijen[0]!.id, revision: rijen[0]!.revision + 1, kaarten } };
  });
  app.post<{ Body: { id: string; revision: number; kaarten: string[] } }>("/api/contact-dubbel/terug", { schema: { body: object({ id: contactId, revision: integer(1), kaarten: { ...list(string(KAART), 50), minItems: 2 } }, ["id", "revision", "kaarten"]) } }, async (req) => {
    const me = uid(req), b = req.body, kaarten = b.kaarten.map((k) => parseVCard(k));
    if (!db.prepare("SELECT 1 FROM contacts WHERE id=? AND user_id=? AND revision=?").get(b.id, me, b.revision)) throw bad("Dit contact is intussen gewijzigd, dus terugdraaien kan niet meer.", 409);
    db.transaction(() => {
      bewaar(me, b.id, kaarten[0].data);
      for (const c of kaarten.slice(1)) db.prepare("INSERT INTO contacts VALUES (?,?,?,?,?,?,1,?)").run(crypto.randomUUID(), me, c.name, c.email, c.phone, c.data, Date.now());
    })();
    return { ok: true };
  });
  /** Dit zijn verschillende mensen: niet meer voorstellen. */
  app.post<{ Body: { ids: string[] } }>("/api/contact-dubbel/apart", { schema: { body: object({ ids: { ...list(contactId, 50), minItems: 2 } }, ["ids"]) } }, async (req) => {
    const me = uid(req), bestaat = new Set(vanMij(me).map((r) => r.id)), ids = req.body.ids.filter((id) => bestaat.has(id)), los = apart(me);
    ids.forEach((a, i) => ids.slice(i + 1).forEach((b) => los.add(paar(a, b))));
    setSetting(apartNaam(me), JSON.stringify([...los].filter((p) => p.split("|").every((id) => bestaat.has(id))).slice(-5000)));
    return { ok: true };
  });
}
