/**
 * Van het verhuisbestand naar de kluis: wat komt erbij, wat staat er al, en wat past niet. Schrijft zelf niets. Een tweede keer
 * overzetten maakt geen dubbele gegevens: alles houdt zijn nummer uit Tools, en wat je hier intussen wijzigde blijft staan.
 */
import { naamVan, schoonmaken, SOORTEN, veldNaam } from "../stam/schema.js";
export const NAMEN = { persoon: "Mensen", identiteit: "Documenten", foto: "Foto’s van documenten", adres: "Adressen", organisatie: "Organisaties", reis: "Reizen", relatie: "Relaties", formulier: "Vaste gegevens voor formulieren", handtekening: "Handtekening" };
const ID = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/, wijst = (v) => typeof v === "string" && ID.test(v);
/** Hoort bij de telefoon of de assistent van Tools en betekent hier niets. */
const NIET = ["contact", "delen"];

/** items = wat er in de kluis staat (zonder prullenbak); weg = nummers die in de prullenbak liggen. */
export function maakPlan(j, items, weg = new Set()) {
  const er = new Map(items.map((i) => [i.id, i])), schrijf = [], fotos = [], problemen = [], nummers = new Map(), tel = {}, bij = (soort, wat) => { (tel[soort] ??= { bestand: 0, nieuw: 0, stond: 0 })[wat]++; };
  const profiel = j.records.find((r) => r.type === "profiel")?.fields?.persoon ?? "", ik = items.find((i) => i.soort === "stam" && i.type === "persoon" && i.velden.ik === "ja");
  // Stond je hier al? Dan worden het niet twee keer dezelfde persoon.
  if (ik && profiel && ik.id !== profiel && !er.has(profiel)) { const p = j.records.find((r) => r.id === profiel)?.fields ?? {}, zelfde = p.geboortedatum && ik.velden.geboortedatum ? p.geboortedatum === ik.velden.geboortedatum : (p.naam ?? "").toLowerCase() === (ik.velden.naam ?? "").toLowerCase(); if (zelfde) nummers.set(profiel, ik.id); }
  // Een nummer uit de prullenbak kan niet opnieuw. Altijd hetzelfde volgende nummer, zodat een tweede keer ook dan niets dubbel maakt.
  for (const r of j.records) if (ID.test(r.id) && weg.has(r.id)) { let id = r.id; for (let n = 0; n < 16 && weg.has(id); n++) id = id.slice(0, -1) + ((parseInt(id.at(-1), 16) + 1) % 16).toString(16); nummers.set(r.id, id); }
  const nr = (id) => nummers.get(id) ?? id, records = j.records.filter((r) => SOORTEN[r.type] && ID.test(r.id)), alle = new Map(); let onbekend = j.records.filter((r) => r.type !== "profiel" && !records.includes(r)).length;
  for (const r of records) {
    const velden = {}, id = nr(r.id), oud = er.get(id);
    for (const [veld, w] of Object.entries(r.fields ?? {})) {
      if (NIET.includes(veld) || typeof w !== "string") continue; const waarde = wijst(w) ? nr(w) : w;
      try { Object.assign(velden, schoonmaken(r.type, { [veld]: waarde })); } catch { problemen.push({ id, veld: veldNaam(r.type, veld), tekst: w }); }
    }
    if (velden.afgifte && velden.geldig && velden.afgifte > velden.geldig) { problemen.push({ id, veld: veldNaam(r.type, "afgifte"), tekst: velden.afgifte }); delete velden.afgifte; }
    if (r.id === profiel && (!ik || ik.id === id)) velden.ik = "ja"; bij(r.type, "bestand"); const label = String(r.label ?? "").trim().slice(0, 120);
    if (oud?.soort === "stam" && oud.type === r.type) { bij(r.type, "stond"); const leeg = Object.fromEntries(Object.entries(velden).filter(([v]) => !oud.velden[v])); alle.set(id, oud); if (Object.keys(leeg).length) schrijf.push({ oud, id, inhoud: { velden: { ...oud.velden, ...leeg } } }); }
    else { const inhoud = { soort: "stam", type: r.type, naam: label, velden }; bij(r.type, "nieuw"); alle.set(id, { id, ...inhoud }); schrijf.push({ oud: null, id, inhoud }); }
  }
  // Een naam die Tools zelf maakte, loopt hier ook vanzelf mee; alleen een eigen naam blijft staan.
  const vind = (id) => alle.get(id) ?? er.get(id) ?? null, kaal = (s) => s.toLowerCase().replace(/[\s,.]+/g, " ").trim();
  for (const s of schrijf) if (!s.oud && s.inhoud.type !== "formulier") { const v = s.inhoud.velden, auto = [naamVan({ ...s.inhoud, naam: "" }, vind), v.adres, v.naam, [v.voornamen, v.naam].filter(Boolean).join(" ")].filter(Boolean).map(kaal); if (s.inhoud.type === "relatie" || auto.includes(kaal(s.inhoud.naam)) || /^Reis van /.test(s.inhoud.naam)) s.inhoud = { ...s.inhoud, naam: "" }; }
  for (const f of j.fotos) { const doc = nr(f.document), kant = f.kant === "back" ? "achter" : "voor"; bij("foto", "bestand"); if (!alle.has(doc)) { onbekend++; continue; } if (items.some((i) => i.bij === doc && i.kant === kant)) bij("foto", "stond"); else { bij("foto", "nieuw"); fotos.push({ doc, kant, type: f.type === "image/png" ? "image/png" : "image/jpeg", data: f.data, sha256: f.sha256 }); } }
  const teken = /^data:image\/png;base64,[A-Za-z0-9+/=]{40,}$/.test(j.handtekening ?? "") && j.handtekening.length < 120_000 ? { soort: "stam", type: "handtekening", naam: "Handtekening", velden: {}, beeld: j.handtekening, verhouding: +j.verhouding > 0 ? +j.verhouding : 3 } : null;
  if (j.handtekening) { bij("handtekening", "bestand"); if (items.some((i) => i.type === "handtekening")) bij("handtekening", "stond"); else if (teken) { bij("handtekening", "nieuw"); schrijf.push({ oud: null, id: crypto.randomUUID(), inhoud: teken }); } else onbekend++; }
  // Klopt het aantal met wat Tools erin stopte?
  const beloofd = j.aantallen ?? {}, mist = Object.keys(NAMEN).filter((s) => Object.hasOwn(beloofd, s) && beloofd[s] !== (tel[s]?.bestand ?? 0));
  return { schrijf, fotos, problemen: problemen.map((p) => ({ ...p, bij: vind(p.id) ? naamVan(vind(p.id), vind) : "" })), tel, onbekend, mist, bron: j };
}
