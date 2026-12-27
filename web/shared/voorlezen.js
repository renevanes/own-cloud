/**
 * Voorlezen met de stem van het toestel zelf. Alleen stemmen die op het toestel staan: een stem die de tekst naar een ander bedrijf
 * stuurt om hem uit te spreken gebruiken we niet. In de app doet Voorlezer.java het, in de browser speechSynthesis.
 */
const GEEN = "Er staat geen stem voor deze taal op dit apparaat. Zet er een neer bij de instellingen van je toestel, onder Tekst-naar-spraak.";
let enig;
export const voorlezer = () => (enig ??= maak());

function maak() {
  const telefoon = window.EigenPhone, app = typeof telefoon?.voorlezen === "function", spraak = window.speechSynthesis;
  let nu = null, nummer = 0; // { zinnen, i, taal, tempo, titel, sub, bij, klaar, fout, leest, id }
  const stemmen = async () => { let l = spraak.getVoices(); if (!l.length) { await new Promise((r) => { spraak.addEventListener("voiceschanged", r, { once: true }); setTimeout(r, 1200); }); l = spraak.getVoices(); } return l.filter((s) => s.localService); };
  const meld = () => {
    if (navigator.mediaSession && nu) { navigator.mediaSession.metadata = new MediaMetadata({ title: nu.titel, artist: nu.sub }); navigator.mediaSession.playbackState = nu.leest ? "playing" : "paused"; }
    telefoon?.speler?.(JSON.stringify(nu ? { titel: nu.titel, sub: nu.sub, beeld: "", speelt: nu.leest, live: true, plek: 0, duur: 0, snelheid: 1 } : {}));
  };
  function op(i) { nu.i = i; nu.bij?.(i, nu.leest); }
  function klaar() { const oud = nu; nu = null; oud.leest = false; if (!oud.door?.()) meld(); oud.klaar?.(); }
  function mis(tekst) { const oud = nu; stil(); nu = null; meld(); oud?.fout?.(tekst); }
  function stil() { nummer++; if (app) telefoon.voorlezen("{}"); else spraak?.cancel(); }
  async function ga() {
    const dit = nu, id = ++nummer; dit.leest = true; dispatchEvent(new CustomEvent("geluid", { detail: "voorlezen" })); meld(); op(dit.i);
    if (app) { telefoon.voorlezen(JSON.stringify({ id, zinnen: dit.zinnen.map((z) => z.t), vanaf: dit.i, taal: dit.taal, tempo: dit.tempo })); return; }
    const korte = dit.taal.slice(0, 2).toLowerCase(), l = (await stemmen()).filter((s) => s.lang.toLowerCase().startsWith(korte)), stem = l.find((s) => s.lang.toLowerCase() === dit.taal.toLowerCase()) ?? l.find((s) => s.default) ?? l[0];
    if (id !== nummer) return; if (!stem) return mis(GEEN);
    spraak.cancel();
    const zeg = (i) => {
      if (id !== nummer) return; if (i >= dit.zinnen.length) return klaar();
      const u = new SpeechSynthesisUtterance(dit.zinnen[i].t); Object.assign(u, { voice: stem, lang: stem.lang, rate: dit.tempo });
      u.onstart = () => { if (id === nummer) op(i); }; u.onend = () => zeg(i + 1); u.onerror = (e) => { if (id === nummer && !["canceled", "interrupted"].includes(e.error)) mis("Voorlezen lukt nu niet."); };
      dit.uiting = u; spraak.speak(u); // vasthouden: anders ruimt de browser hem op en komt er geen eind
    };
    zeg(dit.i);
  }
  const doe = { speel: () => { if (nu && !nu.leest) ga(); }, pauze() { if (!nu?.leest) return; stil(); nu.leest = false; meld(); nu.bij?.(nu.i, false); }, stop() { const oud = nu; if (!oud) return; stil(); nu = null; meld(); oud.gestopt?.(); } };
  addEventListener("geluid", (e) => { if (e.detail !== "voorlezen" && nu) { stil(); const oud = nu; nu = null; oud.gestopt?.(); } }); // iets anders speelt: de knoppen op de telefoon zijn daarvan
  addEventListener("eigenphone", ({ detail: d }) => {
    if (!nu) return;
    if (d?.type === "speler") return doe[d.doe]?.();
    if (d?.type !== "voorlezen" || d.id !== nummer) return;
    if (d.wat === "zin") op(d.zin); else if (d.wat === "klaar") klaar(); else if (d.wat === "pauze") doe.pauze(); else mis(d.wat === "stem" ? GEEN : "Voorlezen lukt nu niet.");
  });
  return {
    kan: app || !!spraak, bezig: () => !!nu, leest: () => !!nu?.leest, ...doe,
    /** zinnen: [{ t }]. bij(i, leest) bij elke zin en bij pauze; klaar() aan het eind (dan mag er meteen een volgend stuk komen); gestopt(); fout(tekst); door() = er komt een volgend stuk (dan blijft de melding op de telefoon staan). */
    start(wat) { if (nu) stil(); nu = { taal: "nl", tempo: 1, i: 0, titel: "", sub: "", ...wat }; return ga(); },
    tempo(t) { if (!nu) return; nu.tempo = t; if (nu.leest) { stil(); ga(); } },
    naar(i) { if (!nu) return; nu.i = Math.max(0, Math.min(nu.zinnen.length - 1, i)); if (nu.leest) { stil(); ga(); } else op(nu.i); },
    plek: () => nu?.i ?? 0,
  };
}
