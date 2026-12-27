import { vak } from "./vak.js";
/**
 * Een plek op dit toestel voor dingen die ook zonder verbinding moeten werken (afleveringen, boeken). Alles staat in een eigen verzameling
 * van de browser, op slot (vak.js), waarvan de naam met "eigen-private-" begint: uitloggen wist hem dus (sw.js, dat ook deze namen kent). De lijst met namen
 * staat erin, zodat ook die dan weg is.
 *   haal(x) = het adres van het bestand, stand(id) = waar je plek heen gaat (PUT) zodra er weer verbinding is.
 */
export const kan = () => "caches" in window && !!navigator.serviceWorker;
/** Zorgt dat de app zelf ook zonder verbinding open kan. Eerst dit, want hoorde de verzameling bij een ander account, dan wist sw.js hem. */
export const klaarzetten = () => new Promise((klaar, mis) => {
  const sw = navigator.serviceWorker.controller; if (!sw) return klaar();
  const kanaal = new MessageChannel(); kanaal.port1.onmessage = (e) => (e.data?.error ? mis(new Error(e.data.error)) : klaar()); setTimeout(klaar, 5000); sw.postMessage({ type: "keep-app" }, [kanaal.port2]);
});
export function bewaarplek(naam, o) {
  const VAK = `eigen-private-${naam}`, LIJST = `/${naam}-bewaard/lijst`, STAND = `/${naam}-bewaard/stand`, adres = (id) => `/${naam}-bewaard/${id}`;
  const lees = async (wat, leeg) => { const r = await (await vak(VAK)).match(wat); return r ? r.json() : leeg; };
  const schrijf = async (wat, v) => (await vak(VAK)).put(wat, new Response(JSON.stringify(v)));
  const bezig = new Map();

  const lijst = async () => { try { return kan() ? await lees(LIJST, []) : []; } catch { return []; } };
  const voortgang = (id) => bezig.get(id)?.deel;

  /** `stap` krijgt telkens het deel dat binnen is (0 tot 1). */
  async function bewaar(a, stap) {
    if (bezig.has(a.id)) return;
    const stop = new AbortController(); bezig.set(a.id, { stop, deel: 0 });
    try {
      const { quota = Infinity, usage = 0 } = await navigator.storage?.estimate?.() ?? {}; if (a.grootte && quota - usage < a.grootte * 1.2) throw new Error("Er is te weinig ruimte vrij op dit apparaat.");
      navigator.storage?.persist?.().catch(() => {}); await klaarzetten();
      const r = await fetch(o.haal(a), { signal: stop.signal });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "Bewaren lukt nu niet.");
      const totaal = Number(r.headers.get("content-length")) || a.grootte || 0; let bytes = 0, laatst = 0;
      const teller = new TransformStream({ transform(stuk, c) { bytes += stuk.length; if (totaal && Date.now() - laatst > 400) { laatst = Date.now(); bezig.get(a.id).deel = Math.min(1, bytes / totaal); stap?.(); } c.enqueue(stuk); } });
      await (await vak(VAK)).put(adres(a.id), new Response(r.body.pipeThrough(teller), { headers: { "content-type": r.headers.get("content-type") ?? o.soort } }));
      if (r.headers.get("content-length") && bytes < totaal) throw new Error("Het bestand kwam niet helemaal binnen. Probeer het opnieuw.");
      await schrijf(LIJST, [{ ...a, grootte: bytes, bewaard: Date.now() }, ...(await lees(LIJST, [])).filter((x) => x.id !== a.id)]);
    } catch (e) { await (await vak(VAK)).delete(adres(a.id)); if (e.name !== "AbortError") throw e; }
    finally { bezig.delete(a.id); stap?.(); }
  }
  async function weg(id) {
    bezig.get(id)?.stop.abort();
    await schrijf(LIJST, (await lees(LIJST, [])).filter((x) => x.id !== id)); await (await vak(VAK)).delete(adres(id));
  }
  /** Het bewaarde bestand zelf, of null. */
  async function bestand(id) { if (!kan()) return null; try { return await (await (await vak(VAK)).match(adres(id)))?.blob() ?? null; } catch { return null; } }
  /** Zonder verbinding verder gegaan: onthouden, en later alsnog naar je cloud. */
  async function onthoud(id, stand) {
    if (!kan()) return;
    await schrijf(STAND, { ...(await lees(STAND, {})), [id]: stand });
    await schrijf(LIJST, (await lees(LIJST, [])).map((x) => (x.id === id ? { ...x, klaar: false, ...stand } : x)));
  }
  async function stuurStand(api) {
    if (!kan()) return;
    const open = await lees(STAND, {}); if (!Object.keys(open).length) return;
    await schrijf(STAND, {});
    for (const [id, stand] of Object.entries(open)) try { await api(o.stand(id), { method: "PUT", body: stand }); } catch (e) { if (e.status !== 404) await onthoud(Number(id), stand); }
  }
  return { kan, lijst, voortgang, bewaar, weg, bestand, onthoud, stuurStand };
}
