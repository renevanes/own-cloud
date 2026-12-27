import { kan, klaarzetten } from "/shared/bewaren.js";
import { vak as openVak } from "/shared/vak.js";

/**
 * Je leeslijst op dit toestel, zodat je ook zonder internet kunt lezen: de tekst van alles wat nog te lezen is en van je bladwijzers. In
 * de app gaat dat vanzelf; in een browser alleen als je het aanzet, want die computer kan van een ander zijn. Uitloggen wist alles
 * (sw.js). Wat je zonder verbinding afvinkt, gaat later alsnog naar je cloud.
 */
const VAK = "eigen-private-later-lezen", LIJST = "/later-lezen-bewaard/lijst", STAND = "/later-lezen-bewaard/stand", KEUZE = "later-lezen-mee", adres = (id) => `/later-lezen-bewaard/${id}`;
const lees = async (vak, wat, leeg) => { const r = await vak.match(wat); return r ? r.json() : leeg; };
const schrijf = (vak, wat, v) => vak.put(wat, new Response(JSON.stringify(v), { headers: { "content-type": "application/json" } }));
const regelVan = ({ tekst, uitleg, ...kort }) => kort;
/** Geen verbinding, of je cloud is even weg (dan antwoordt sw.js met 503). */
export const zonderNet = (e) => !e.status || e.status >= 502;

export const mag = () => kan() && (localStorage.getItem(KEUZE) ?? (window.EigenPhone ? "1" : "0")) === "1";
export async function zetMee(aan) { localStorage.setItem(KEUZE, aan ? "1" : "0"); if (!aan) await wis(); }
export const wis = async () => { if (kan()) await caches.delete(VAK); };

export const lijst = async () => { try { return kan() && await caches.has(VAK) ? await lees(await openVak(VAK), LIJST, []) : []; } catch { return []; } };
export const stuk = async (id) => { try { return kan() && await caches.has(VAK) ? await lees(await openVak(VAK), adres(id), null) : null; } catch { return null; } };

/** Zonder verbinding iets veranderen: hier meteen, in je cloud zodra het weer kan. Geeft de pagina terug, of null als hij hier niet staat. */
export async function pas(id, wat) {
  const oud = await stuk(id); if (!oud) return null;
  const vak = await openVak(VAK), nieuw = { ...oud, ...wat }, open = await lees(vak, STAND, {});
  await schrijf(vak, STAND, { ...open, [id]: { ...open[id], ...wat } }); await schrijf(vak, adres(id), nieuw);
  await schrijf(vak, LIJST, (await lees(vak, LIJST, [])).map((x) => (x.id === id ? regelVan(nieuw) : x)));
  return nieuw;
}
async function stuur(vak, api) {
  const open = await lees(vak, STAND, {});
  for (const [id, wat] of Object.entries(open)) {
    try { await api(`/api/later-lezen/${id}`, { method: "PATCH", body: wat }); } catch (e) { if (zonderNet(e)) throw e; } // is hij intussen weg, dan hoeft het niet meer
    const nu = await lees(vak, STAND, {}); if (JSON.stringify(nu[id]) === JSON.stringify(wat)) { delete nu[id]; await schrijf(vak, STAND, nu); }
  }
}

let bezig = null;
/** Gelijk maken met je cloud. Eén tegelijk; alleen wat veranderde komt binnen. */
export function bij(api) {
  if (!mag() || !navigator.onLine) return Promise.resolve();
  return (bezig ??= (async () => {
    await klaarzetten();
    // Dezelfde verzameling tot het eind: log je intussen uit, dan schrijft dit niets meer terug.
    const vak = await openVak(VAK); await stuur(vak, api);
    const { stukken, perKeer } = await api("/api/later-lezen/mee"), wil = new Map(stukken), hier = new Map((await lees(vak, LIJST, [])).map((x) => [x.id, x]));
    for (const id of hier.keys()) if (!wil.has(id)) { hier.delete(id); await vak.delete(adres(id)); }
    const nodig = stukken.filter(([id, op]) => hier.get(id)?.gewijzigd !== op).map(([id]) => id), klaar = () => schrijf(vak, LIJST, stukken.map(([id]) => hier.get(id)).filter(Boolean));
    if (nodig.length) navigator.storage?.persist?.().catch(() => {});
    for (let i = 0; i < nodig.length; i += perKeer) {
      const { items } = await api(`/api/later-lezen/mee?ids=${nodig.slice(i, i + perKeer).join(",")}`);
      for (const s of items) { await schrijf(vak, adres(s.id), s); hier.set(s.id, regelVan(s)); }
      await klaar();
    }
    await klaar();
  })().finally(() => { bezig = null; }));
}
