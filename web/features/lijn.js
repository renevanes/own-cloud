/**
 * De open lijn naar je cloud (src/lijn): zolang je de app voor je hebt, vertelt de cloud meteen wat er verandert. Valt hij weg, dan probeert de
 * app het steeds opnieuw; ondertussen werkt alles zoals zonder lijn. Niets rekent er dus op dat hij er is.
 */
const STIL = 50_000, VERBORGEN = 60_000, EERST = 1_000, LANGST = 30_000, RUSTIG = 5 * 60_000;

export function createLijn() {
  const luisteraars = new Map(), bijBegin = new Set(), bijEinde = new Set();
  let id = null, stop = null, gestart = false, wacht, straks, keer = 0;

  const mag = () => gestart && (!document.querySelector("#app").hidden || !!document.querySelector("#gast")) && navigator.onLine !== false;
  /** Alles wat over de lijn komt, is één object; elk onderdeel luistert naar zijn eigen naam daarin. */
  function kreeg(o) {
    if (o.lijn) { id = o.lijn; for (const f of bijBegin) f(id); }
    for (const naam in o) for (const f of luisteraars.get(naam) ?? []) try { f(o[naam], o); } catch (e) { console.error(e); }
  }
  async function open() {
    clearTimeout(wacht); if (stop || !mag()) return;
    const c = stop = new AbortController(); let stilte, sinds = 0, later = 0;
    const leeft = () => { clearTimeout(stilte); stilte = setTimeout(() => c.abort(), STIL); };
    try {
      leeft();
      const r = await fetch("/api/lijn", { headers: { accept: "text/event-stream" }, signal: c.signal, cache: "no-store" });
      if (!r.ok || !r.headers.get("content-type")?.startsWith("text/event-stream")) { later = r.status === 503 ? 0 : RUSTIG; throw new Error(String(r.status)); } // een oudere server kent hem niet
      sinds = Date.now(); const lezer = r.body.pipeThrough(new TextDecoderStream()).getReader(); let rest = "";
      for (;;) {
        const { value, done } = await lezer.read(); if (done) break;
        leeft(); rest += value; const delen = rest.split("\n\n"); rest = delen.pop();
        for (const d of delen) if (d.startsWith("data: ")) kreeg(JSON.parse(d.slice(6)));
      }
    } catch { /* hieronder opnieuw */ }
    clearTimeout(stilte); c.abort(); stop = null; const was = id; id = null;
    if (was) for (const f of bijEinde) f();
    if (!mag() || document.hidden) return;
    // Steeds wat langer, en niet allemaal op hetzelfde moment: na een herstart komt iedereen tegelijk terug.
    keer = sinds && Date.now() - sinds > 10_000 ? 0 : keer + 1;
    wacht = setTimeout(open, later || Math.min(LANGST, EERST * 2 ** Math.min(keer, 5)) * (0.5 + Math.random() / 2));
  }
  const dicht = () => { clearTimeout(wacht); stop?.abort(); };
  document.addEventListener("visibilitychange", () => { clearTimeout(straks); if (document.hidden) straks = setTimeout(dicht, VERBORGEN); else { keer = 0; void open(); } });
  addEventListener("online", () => { keer = 0; void open(); });
  addEventListener("offline", dicht); addEventListener("pagehide", dicht); addEventListener("pageshow", (e) => { if (e.persisted) void open(); });

  return {
    /** Zodra je bent ingelogd (verversen.js). */
    start() { if (gestart) return; gestart = true; void open(); },
    /** Het nummer van de lijn, of null als hij nu niet open is. */
    id: () => id,
    /** Luister naar wat de cloud onder deze naam stuurt. */
    bij(naam, f) { if (!luisteraars.has(naam)) luisteraars.set(naam, new Set()); luisteraars.get(naam).add(f); return () => luisteraars.get(naam).delete(f); },
    bijBegin(f) { bijBegin.add(f); return () => bijBegin.delete(f); },
    bijEinde(f) { bijEinde.add(f); return () => bijEinde.delete(f); },
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createLijn };
