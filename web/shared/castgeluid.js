/**
 * Het geluid van de speler: gewoon op dit toestel, of op een Chromecast of luidspreker in huis. Voor de speler is het één ding dat zich
 * gedraagt als <audio>, met dezelfde velden en gebeurtenissen. Afspelen in huis kan alleen in de app (Casten.java); de app geeft het
 * openbare adres van het geluid door, en het apparaat haalt het zelf op.
 */
const DOOR = ["timeupdate", "ended", "durationchange", "playing", "pause", "play", "error", "loadedmetadata"];
export function maakGeluid(telefoon, mis) {
  const echt = new Audio(), g = new EventTarget(), luisteraars = new Set(); echt.preload = "auto";
  let ver = null, stuk = null, st = {}, zoek = { apparaten: [], zoekt: false };
  for (const n of DOOR) echt.addEventListener(n, () => { if (!ver) g.dispatchEvent(new Event(n)); });
  const roep = (n) => g.dispatchEvent(new Event(n)), zeg = (doe, meer) => telefoon.cast(JSON.stringify({ doe, ...meer }));
  const nuPlek = () => (st.plek ?? 0) + (st.staat === "speelt" ? ((Date.now() - st.op) / 1000) * (stuk?.live ? 1 : st.snel ?? 1) : 0);
  const gelijk = (naam) => Object.defineProperty(g, naam, { get: () => echt[naam], set: (w) => { echt[naam] = w; } });
  const beide = (naam, get, set) => Object.defineProperty(g, naam, { get: () => (ver ? get() : echt[naam]), set: (w) => (ver ? set?.(w) : (echt[naam] = w)) });
  gelijk("defaultPlaybackRate");
  beide("src", () => stuk?.url ?? ""); beide("error", () => null); beide("ended", () => st.staat === "klaar"); beide("duration", () => st.duur || NaN); beide("readyState", () => (["speelt", "pauze"].includes(st.staat) ? 4 : 0));
  beide("currentTime", nuPlek, (s) => { st.plek = s; st.op = Date.now(); zeg("naar", { n: s }); });
  beide("playbackRate", () => st.snel ?? 1, (n) => { if (n === st.snel) return; st = { ...st, plek: nuPlek(), op: Date.now(), snel: n }; if (st.staat) zeg("snelheid", { n }); });
  beide("volume", () => (st.volume >= 0 ? st.volume : 1), (n) => { st.volume = n; zeg("volume", { n }); });

  Object.assign(g, {
    echt,
    play() {
      if (!ver) return echt.play();
      if (stuk?.wacht) {
        const { wacht, ...s } = stuk; stuk = s; st = { staat: "verbinden", plek: s.plek, op: Date.now(), snel: s.snelheid, duur: s.duur, volume: st.volume, wil: true };
        zeg("speel", { id: ver.id, nieuw: ver.nieuw, stuk: s }); ver.nieuw = false;
      } else { st.wil = true; zeg("verder"); }
      return Promise.resolve();
    },
    pause() { if (!ver) return echt.pause(); if (st.wil) { st.wil = false; zeg("pauze"); } roep("pause"); },
    load() { if (!ver) return echt.load(); if (st.staat) zeg("pauze"); stuk = null; st = { volume: st.volume }; },
    removeAttribute(n) { if (!ver) echt.removeAttribute(n); },
    // ───────── In huis ─────────
    kan: typeof telefoon?.cast === "function",
    ver: () => ver, zoek: () => zoek, bij: (f) => { luisteraars.add(f); return () => luisteraars.delete(f); },
    zoeken() { zoek = { apparaten: [], zoekt: true }; zeg("zoek"); },
    /** Naar een apparaat, of terug naar dit toestel (null). Het stuk moet daarna opnieuw geladen worden. */
    naar(apparaat) {
      if (!ver && apparaat) { echt.pause(); echt.removeAttribute("src"); echt.load(); }
      if (ver && !apparaat) zeg("stop");
      ver = apparaat ? { ...apparaat, nieuw: true } : null; stuk = null; st = {};
    },
    /** Wat er daar moet spelen; begint bij play(). */
    zet(s) { stuk = { ...s, wacht: true }; st = { volume: st.volume, plek: s.plek, op: Date.now(), duur: s.duur, snel: s.snelheid }; },
  });
  addEventListener("eigenphone", ({ detail: d }) => {
    if (d?.type !== "cast") return;
    if (d.apparaten) { zoek = d; for (const f of luisteraars) f(zoek); return; }
    if (!ver || !st.staat) return;
    const was = st.staat; st = { ...st, staat: d.staat, plek: d.plek, op: Date.now(), duur: d.duur || st.duur, volume: d.volume };
    if (d.staat === "weg" || d.staat === "fout") { mis(ver.naam, d.staat, d.plek || 0); return; }
    if (d.staat === "klaar") { st.wil = false; roep("ended"); return; }
    // Iemand bediende het apparaat zelf, of een andere telefoon.
    if (d.staat === "speelt" && was !== "speelt") { if (!st.wil) { st.wil = true; roep("play"); } roep("durationchange"); roep("playing"); }
    if (d.staat === "pauze" && st.wil && was === "speelt") { st.wil = false; roep("pause"); }
    roep("timeupdate");
  });
  return g;
}
