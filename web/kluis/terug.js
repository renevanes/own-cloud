/**
 * Een map uit de kluis terug naar Bestanden: het omgekeerde van op slot zetten (mappen.js). Het toestel opent elk bestand en stuurt de gewone inhoud naar
 * Bestanden (src/kluis/uit.ts). Pas als alles daar staat gaat de map in de kluis naar de prullenbak. Breekt het af, dan staat alles nog in de kluis. In de
 * kop van elke map staat dan `naar`, de map in Bestanden: de volgende keer gaat het daar verder met wat nog miste.
 */
import { DEEL, inhoud } from "./geheim.js";
import { inhoudVan, isMap, mapVan } from "./mappen.js";

/** Wat er terug kan: een map met alles erin, of één ding. `blijft` = wat niet open kan en dus in de kluis blijft. */
export function watGaat(items, i) {
  const alles = isMap(i) ? inhoudVan(items, i.id) : [i], kan = (x) => ["bestand", "notitie"].includes(x.soort);
  return { bestanden: alles.filter((x) => x.soort === "bestand"), notities: alles.filter((x) => x.soort === "notitie"), mappen: alles.filter(isMap), blijft: alles.filter((x) => !isMap(x) && !kan(x)) };
}

/**
 * `k` = { items(), api (rechtstreeks naar de cloud), haal(pad) (een deel uit de kluis), schrijf(item, inhoud), wis(item), titel(item), stop() }.
 * `doel` = de map in Bestanden waar het heen gaat (0 = bovenaan); zonder doel gaat een map terug naar waar hij stond, en één ding naar boven.
 * Geeft { aantal, naam, mis }: naam = hoe de map of het bestand in Bestanden heet, mis = namen van wat niet open ging en in de kluis blijft.
 */
export async function zetTerug(k, item, { doel, voortgang } = {}) {
  const { bestanden, notities, mappen: onder, blijft } = watGaat(k.items(), item), mappen = new Map(), mis = [...blijft]; let er = [], naam = "";
  const maak = async (m, extra) => { const nieuw = await k.api("POST", "/api/kluis/uit/map", { naam: m.naam, ...extra }); await k.schrijf(m, { naar: nieuw.id }); return nieuw; };
  if (isMap(item)) {
    let boven = null;
    if (item.naar) try { boven = await k.api("GET", `/api/kluis/bron/${item.naar}`); er = boven.items; } catch (err) { if (err.status !== 404) throw err; }
    boven ??= await maak(item, doel ? { ouder: doel } : doel === undefined && item.bron?.id ? { was: item.bron.id } : {});
    mappen.set(item.id, boven.id); naam = boven.naam;
    // Van boven naar beneden, zodat de map waar iets in komt er altijd al is.
    for (let nog = onder; nog.length;) {
      const nu = nog.filter((m) => mappen.has(m.in)); if (!nu.length) break;
      for (const m of nu) { stop(k); mappen.set(m.id, (er.find((f) => f.isMap && (f.id === m.naar || f.id === m.bron?.id)) ?? await maak(m, { ouder: mappen.get(m.in) })).id); }
      nog = nog.filter((m) => !mappen.has(m.id));
    }
  }
  const klaar = [], alles = [...bestanden, ...notities], maat = (i) => i.grootte ?? 0, totaal = alles.reduce((s, i) => s + maat(i) + 1, 0) || 1; let gedaan = 0;
  // Staat dit er al van een vorige keer? Elk bestand in Bestanden telt voor één ding uit de kluis, want in de kluis mogen twee dingen hetzelfde heten.
  const geteld = new Set(), staatEr = (map, heet, grootte, wanneer) => {
    const f = er.find((x) => !x.isMap && !geteld.has(x.id) && x.ouder === map && zelfdeNaam(x.naam, heet) && x.grootte === grootte && x.gewijzigd === wanneer); if (f) geteld.add(f.id); return !!f;
  };
  for (const i of alles) {
    stop(k); const map = mappen.get(i.in) ?? doel ?? 0, meld = (bij) => voortgang?.(k.titel(i), Math.min(99, Math.floor(((gedaan + bij) / totaal) * 100))); meld(0);
    const tekst = i.soort === "notitie" ? new TextEncoder().encode(i.tekst ?? "") : null, heet = tekst ? `${k.titel(i)}.txt` : i.naam, grootte = tekst ? tekst.length : i.grootte, wanneer = Math.round(i.gewijzigd) || Date.now();
    if (!staatEr(map, heet, grootte, wanneer)) {
      const upload = crypto.randomUUID(), doos = tekst ? null : await inhoud(i.sleutel, i.id, i.delen).catch(() => null); let bytes = 0, goed = true;
      for (let n = 0; n * DEEL < grootte; n++) {
        stop(k); let deel;
        if (tekst) deel = tekst.slice(n * DEEL, (n + 1) * DEEL);
        // Eén kapot bestand houdt de rest niet tegen; geen verbinding wel.
        else { let dicht; try { dicht = await k.haal(`/api/kluis/items/${i.id}/delen/${n}`); } catch (err) { if (err.status !== 404) throw err; goed = false; break; } try { deel = await doos.open(n, dicht); } catch { goed = false; break; } }
        await k.api("PUT", `/api/kluis/uit/deel/${upload}/${n}`, deel); bytes += deel.length; meld(bytes);
      }
      if (!goed || bytes !== grootte) { mis.push(i); gedaan += maat(i) + 1; continue; }
      const f = await k.api("POST", `/api/kluis/uit/bestand/${upload}`, { map, naam: heet, grootte, gewijzigd: wanneer }); if (!isMap(item)) naam = f.naam;
    }
    klaar.push(i); gedaan += maat(i) + 1;
  }
  stop(k);
  if (!isMap(item) && mis.length) throw new Error("Dit gaat niet open. Het blijft in je kluis.");
  // Alles staat in Bestanden. Een map waar nog iets in zit dat niet open ging, blijft in de kluis.
  const houd = new Set(); for (const i of mis) for (let m = mapVan(k.items(), i); m && !houd.has(m.id); m = mapVan(k.items(), m)) houd.add(m.id);
  const wis = (i) => k.wis(k.items().get(i.id) ?? i); for (const i of klaar) await wis(i);
  for (const m of [...(isMap(item) ? [item] : []), ...onder].reverse()) if (!houd.has(m.id)) await wis(m);
  return { aantal: klaar.length, naam, mis: mis.map((i) => k.titel(i)) };
}
/** Iets dat je in de Kluis maakte meteen als gewoon bestand in Bestanden zetten, in map `map` (0 = bovenaan). Geeft { id, naam }. */
export async function zetInBestanden(api, blob, naam, map = 0) {
  const upload = crypto.randomUUID();
  for (let n = 0; n * DEEL < blob.size; n++) await api("PUT", `/api/kluis/uit/deel/${upload}/${n}`, new Uint8Array(await blob.slice(n * DEEL, (n + 1) * DEEL).arrayBuffer()));
  return api("POST", `/api/kluis/uit/bestand/${upload}`, { map, naam, grootte: blob.size, gewijzigd: Date.now() });
}
/** Bestanden zet er "(2)" achter als een naam al bestond. */
const zelfdeNaam = (naam, heet) => naam === heet || naam.replace(/ \(\d+\)(?=(\.[^.]*)?$)/, "") === heet;
const stop = (k) => { if (k.stop()) throw new Error("Gestopt. Alles staat nog in je kluis."); };
