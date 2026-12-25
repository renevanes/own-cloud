/**
 * Afleveringen op dit toestel, om zonder verbinding te luisteren. Ze staan in een eigen verzameling van de browser waarvan de naam met
 * "eigen-private-" begint: uitloggen wist hem dus (sw.js). De lijst met namen staat erin, zodat ook die dan weg is.
 */
const VAK = "eigen-private-podcasts", LIJST = "/podcasts-bewaard/lijst", STAND = "/podcasts-bewaard/stand", adres = (id) => `/podcasts-bewaard/${id}`;
const lees = async (wat, leeg) => { const r = await (await caches.open(VAK)).match(wat); return r ? r.json() : leeg; };
const schrijf = async (wat, v) => (await caches.open(VAK)).put(wat, new Response(JSON.stringify(v)));
const bezig = new Map();
/** Zorgt dat de app zelf ook zonder verbinding open kan. Eerst dit, want hoorde de verzameling bij een ander account, dan wist sw.js hem. */
const klaarzetten = () => new Promise((klaar) => {
  const sw = navigator.serviceWorker.controller; if (!sw) return klaar();
  const kanaal = new MessageChannel(); kanaal.port1.onmessage = () => klaar(); setTimeout(klaar, 5000); sw.postMessage({ type: "keep-app" }, [kanaal.port2]);
});

export const kan = () => "caches" in window && !!navigator.serviceWorker;
export const lijst = async () => { try { return kan() ? await lees(LIJST, []) : []; } catch { return []; } };
export const voortgang = (id) => bezig.get(id)?.deel;

/** `stap` krijgt telkens het deel dat binnen is (0 tot 1). */
export async function bewaar(a, stap) {
  if (bezig.has(a.id)) return;
  const stop = new AbortController(); bezig.set(a.id, { stop, deel: 0 });
  try {
    const { quota = Infinity, usage = 0 } = await navigator.storage?.estimate?.() ?? {}; if (a.grootte && quota - usage < a.grootte * 1.2) throw new Error("Er is te weinig ruimte vrij op dit toestel.");
    navigator.storage?.persist?.().catch(() => {}); await klaarzetten();
    const r = await fetch(`/api/podcasts/aflevering/${a.id}/geluid`, { signal: stop.signal });
    if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? "Bewaren lukt nu niet.");
    const totaal = Number(r.headers.get("content-length")) || a.grootte || 0; let bytes = 0, laatst = 0;
    const teller = new TransformStream({ transform(stuk, c) { bytes += stuk.length; if (totaal && Date.now() - laatst > 400) { laatst = Date.now(); bezig.get(a.id).deel = Math.min(1, bytes / totaal); stap?.(); } c.enqueue(stuk); } });
    await (await caches.open(VAK)).put(adres(a.id), new Response(r.body.pipeThrough(teller), { headers: { "content-type": r.headers.get("content-type") ?? "audio/mpeg" } }));
    if (r.headers.get("content-length") && bytes < totaal) throw new Error("De aflevering kwam niet helemaal binnen. Probeer het opnieuw.");
    await schrijf(LIJST, [{ ...a, grootte: bytes, bewaard: Date.now() }, ...(await lees(LIJST, [])).filter((x) => x.id !== a.id)]);
  } catch (e) { await (await caches.open(VAK)).delete(adres(a.id)); if (e.name !== "AbortError") throw e; }
  finally { bezig.delete(a.id); stap?.(); }
}
export async function weg(id) {
  bezig.get(id)?.stop.abort();
  await schrijf(LIJST, (await lees(LIJST, [])).filter((x) => x.id !== id)); await (await caches.open(VAK)).delete(adres(id));
}
/** Het adres om de bewaarde aflevering te spelen, of null. */
let vorige;
export async function geluid(id) {
  if (!kan()) return null;
  try { const r = await (await caches.open(VAK)).match(adres(id)); if (!r) return null; if (vorige) URL.revokeObjectURL(vorige); return (vorige = URL.createObjectURL(await r.blob())); } catch { return null; }
}
/** Zonder verbinding geluisterd: onthouden, en later alsnog naar je cloud. */
export async function onthoud(id, stand) {
  if (!kan()) return;
  await schrijf(STAND, { ...(await lees(STAND, {})), [id]: stand });
  await schrijf(LIJST, (await lees(LIJST, [])).map((x) => (x.id === id ? { ...x, plek: stand.plek, klaar: !!stand.klaar } : x)));
}
export async function stuurStand(api) {
  if (!kan()) return;
  const open = await lees(STAND, {}); if (!Object.keys(open).length) return;
  await schrijf(STAND, {});
  for (const [id, stand] of Object.entries(open)) try { await api(`/api/podcasts/aflevering/${id}/stand`, { method: "PUT", body: stand }); } catch (e) { if (e.status !== 404) await onthoud(Number(id), stand); }
}
