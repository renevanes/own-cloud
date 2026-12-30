/** Samen typen in een pagina (src/samen). Kaal: wie erbij mag en waar het staat; de rest is voor elk onderdeel hetzelfde. */
import { db } from "../db.js";
import { registreerSamen } from "../samen/index.js";
import { LANGST, magPagina, paginaRij, TITEL } from "./basis.js";
import { schrijf } from "./paginas.js";

registreerSamen("wiki", {
  onderdeel: "wiki", velden: { titel: TITEL, tekst: LANGST }, regel: ["titel"], mag: magPagina,
  lees: (id) => { const p = paginaRij(id); return p && !p.deleted_at ? { velden: { titel: p.titel, tekst: p.tekst }, versie: p.gewijzigd } : null; },
  leesStaat: (id) => { const s = db.prepare("SELECT reeks, staat, versie FROM wiki_samen WHERE pagina_id = ?").get(id) as { reeks: string; staat: string; versie: number } | undefined; return s ? { ...s, staat: new Uint8Array(Buffer.from(s.staat, "base64")) } : null; },
  schrijf: (id, v, door) => schrijf(paginaRij(id)!, { titel: v.titel, tekst: v.tekst }, door),
  schrijfStaat(id, s) {
    if (!s) db.prepare("DELETE FROM wiki_samen WHERE pagina_id = ?").run(id);
    else db.prepare("INSERT INTO wiki_samen (pagina_id, reeks, staat, versie) VALUES (?,?,?,?) ON CONFLICT(pagina_id) DO UPDATE SET reeks = excluded.reeks, staat = excluded.staat, versie = excluded.versie").run(id, s.reeks, Buffer.from(s.staat).toString("base64"), s.versie);
  },
});
