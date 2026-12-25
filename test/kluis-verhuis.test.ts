import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { ANNA, FOTO, JAN, PAS, verhuisInhoud } from "./helpers/verhuis.js";
const laad = (p: string) => import(pathToFileURL(`${process.cwd()}/web/kluis/${p}`).href);
const { maakVerhuis, openVerhuis } = await laad("overzetten/bestand.js"), { maakPlan } = await laad("overzetten/plan.js");
const open = async (over = {}) => openVerhuis(await maakVerhuis({ ...verhuisInhoud(), ...over }, FOTO, "ABCD-EFGH-JKLM-NPQR", 200_000), "abcd efgh jklm npqr");
/** Doet na wat het scherm doet. */
const zet = (items: any[], p: any) => { const m = new Map(items.map((i) => [i.id, i])); for (const s of p.schrijf) { const { id, ...oud } = s.oud ?? {}; m.set(s.id, { ...oud, ...s.inhoud, id: s.id }); } for (const f of p.fotos) m.set(crypto.randomUUID(), { soort: "bestand", bij: f.doc, kant: f.kant }); return [...m.values()]; };

test("openen: goede code, verkeerde code, gewijzigd bestand en iets anders", async () => {
  const b = await maakVerhuis(verhuisInhoud(), FOTO, "ABCDEFGH", 200_000); assert.equal((await openVerhuis(b, "abcd-efgh")).fotos[0].data.length, FOTO[0]!.data.length);
  await assert.rejects(openVerhuis(b, "ABCDEFGX"), /code klopt niet/); const stuk = b.slice(); stuk[14]! ^= 1; await assert.rejects(openVerhuis(stuk, "ABCDEFGH"), /klopt niet|geen verhuisbestand/); await assert.rejects(openVerhuis(new Uint8Array(200), "A"), /geen verhuisbestand/);
  assert.ok(!Buffer.from(b).includes("Jansen"), "er staat niets leesbaars in");
});
test("alles komt over: jij, namen, relaties en foto's; wat Tools zelf bedacht als naam niet", async () => {
  const p = maakPlan(await open(), []), items = zet([], p), v = (id: string) => items.find((i) => i.id === id); assert.deepEqual(p.mist, []); assert.equal(p.onbekend, 0);
  assert.equal(v(JAN).velden.ik, "ja"); assert.equal(v(JAN).naam, ""); assert.equal(v(ANNA).naam, "Mijn meisje"); assert.equal(v(PAS).naam, ""); assert.equal(v(PAS).velden.persoon, ANNA); assert.ok(!("contact" in v(ANNA).velden));
  assert.deepEqual(p.problemen.map((x: any) => [x.bij, x.veld]), [["Mijn meisje", "BSN"]]); assert.equal(items.filter((i) => i.bij === PAS).length, 2); assert.ok(items.some((i) => i.type === "handtekening"));
  // Nog een keer: niets dubbel, en alles telt als aanwezig
  const n = maakPlan(await open(), items); assert.equal(n.schrijf.length + n.fotos.length, 0); assert.ok(Object.values(n.tel).every((t: any) => t.stond === t.bestand && !t.nieuw));
});
test("wat je hier wijzigde blijft staan; lege velden worden aangevuld", async () => {
  const p = maakPlan(await open(), [{ id: ANNA, soort: "stam", type: "persoon", naam: "", velden: { roepnaam: "Annie" } }]), s = p.schrijf.find((x: any) => x.id === ANNA); assert.equal(s.inhoud.velden.roepnaam, "Annie"); assert.equal(s.inhoud.velden.naam, "Jansen");
});
test("stond je hier al, dan word je niet twee keer dezelfde persoon", async () => {
  const mij = { id: crypto.randomUUID(), soort: "stam", type: "persoon", naam: "", velden: { ik: "ja", naam: "Jansen", geboortedatum: "1980-02-03", telefoon: "06" } }, p = maakPlan(await open(), [mij]), items = zet([mij], p);
  assert.equal(items.filter((i) => i.velden?.ik === "ja").length, 1); assert.ok(!items.some((i) => i.id === JAN)); assert.equal(items.find((i) => i.type === "relatie").velden.vanPersoon, mij.id); assert.equal(items.find((i) => i.id === mij.id).velden.telefoon, "06");
});
test("uit de prullenbak: krijgt een vast nieuw nummer, dus ook dan niets dubbel; een onvolledig bestand valt op", async () => {
  const weg = new Set([ANNA]), p = maakPlan(await open(), [], weg), items = zet([], p); assert.ok(!items.some((i) => i.id === ANNA)); const nieuw = items.find((i) => i.naam === "Mijn meisje"); assert.equal(items.find((i) => i.id === PAS).velden.persoon, nieuw.id);
  assert.equal(maakPlan(await open(), items, weg).schrijf.length, 0); assert.deepEqual(maakPlan(await open({ aantallen: { ...verhuisInhoud().aantallen, persoon: 3 } }), []).mist, ["persoon"]);
});
