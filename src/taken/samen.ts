/** Samen typen in een notitie (src/samen). Kaal: wie erbij mag en waar het staat; de rest is voor elk onderdeel hetzelfde. */
import { db } from "../db.js";
import { resourceAccess } from "../delen/toegang.js";
import { registreerSamen } from "../samen/index.js";
import { onthoudVersie } from "./versies.js";

type Rij = { id: number; user_id: number; title: string; body: string; created: number; updated: number };
const rij = (id: number) => db.prepare("SELECT id, user_id, title, body, created, updated FROM user_notes WHERE id = ? AND deleted_at IS NULL").get(id) as Rij | undefined;

registreerSamen("notitie", {
  onderdeel: "notities", velden: { titel: 500, tekst: 200_000 }, regel: ["titel"],
  mag: (id, wie, schrijven) => resourceAccess("note", id, wie, schrijven),
  lees: (id) => { const n = rij(id); return n ? { velden: { titel: n.title, tekst: n.body }, versie: n.updated } : null; },
  leesStaat: (id) => { const s = db.prepare("SELECT reeks, staat, versie FROM notitie_samen WHERE note_id = ?").get(id) as { reeks: string; staat: string; versie: number } | undefined; return s ? { ...s, staat: new Uint8Array(Buffer.from(s.staat, "base64")) } : null; },
  schrijf(id, v, door) {
    const n = rij(id)!, nu = Math.max(Date.now(), n.updated + 1); onthoudVersie(n, door);
    db.prepare("UPDATE user_notes SET title = ?, body = ?, updated = ? WHERE id = ?").run(v.titel.trim(), v.tekst, nu, id); return nu;
  },
  schrijfStaat(id, s) {
    if (!s) db.prepare("DELETE FROM notitie_samen WHERE note_id = ?").run(id);
    else db.prepare("INSERT INTO notitie_samen (note_id, reeks, staat, versie) VALUES (?,?,?,?) ON CONFLICT(note_id) DO UPDATE SET reeks = excluded.reeks, staat = excluded.staat, versie = excluded.versie").run(id, s.reeks, Buffer.from(s.staat).toString("base64"), s.versie);
  },
});
