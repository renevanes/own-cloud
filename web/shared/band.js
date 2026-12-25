/**
 * Live radio pauzeren en terugspoelen. Je toestel houdt bij wat er binnenkomt (MP3 of AAC) en speelt dat af waar je wilt, tot MAX_TIJD
 * terug. Het blijft alleen in het geheugen en is weg zodra je stopt. Gebruikt door de speler (speler.js).
 */
const MAX_TIJD = 60 * 60, MAX_BYTES = 40e6, VOORUIT = 20, STUK = 1;
const SOORTEN = { "audio/mpeg": "audio/mpeg", "audio/mp3": "audio/mpeg", "audio/aac": "audio/aac", "audio/aacp": "audio/aac", "audio/x-aac": "audio/aac" };
export const kanBand = () => typeof MediaSource === "function" && MediaSource.isTypeSupported("audio/mpeg");

const MP3 = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] }; // MPEG 1, 2 en 2.5
const KBPS = { 1: [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], 2: [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160] };
const AAC = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
/** Eén blokje geluid op plek i: { lang (bytes), duur (seconden) }, of null als daar geen blokje begint. */
function blokje(b, i, aac) {
  if (b[i] !== 0xff) return null;
  if (aac) {
    if ((b[i + 1] & 0xf6) !== 0xf0) return null;
    const hz = AAC[(b[i + 2] >> 2) & 15], lang = ((b[i + 3] & 3) << 11) | (b[i + 4] << 3) | (b[i + 5] >> 5);
    return hz && lang > 7 ? { lang, duur: ((b[i + 6] & 3) + 1) * 1024 / hz } : null;
  }
  if ((b[i + 1] & 0xe6) !== 0xe2) return null; // alleen laag 3
  const versie = (b[i + 1] >> 3) & 3, een = versie === 3, hz = MP3[versie]?.[(b[i + 2] >> 2) & 3], kbps = KBPS[een ? 1 : 2][(b[i + 2] >> 4) - 1];
  return hz && kbps ? { lang: Math.floor((een ? 144 : 72) * kbps * 1000 / hz) + ((b[i + 2] >> 1) & 1), duur: (een ? 1152 : 576) / hz } : null;
}
/** Knipt een stroom in hele blokjes en telt hun duur. Rommel ertussen (een naamkaartje, een half blokje aan het begin) valt eruit. */
export function knipper(aac = false) {
  let rest = new Uint8Array(0), vast = false;
  return (nieuw) => {
    const b = new Uint8Array(rest.length + nieuw.length); b.set(rest); b.set(nieuw, rest.length);
    const uit = []; let i = 0;
    while (i + 8 <= b.length) {
      const f = blokje(b, i, aac);
      // Zolang we de maat nog niet hebben, moet er na dit blokje nog een beginnen.
      if (!f || (!vast && i + f.lang + 8 <= b.length && !blokje(b, i + f.lang, aac))) { vast = false; i++; continue; }
      if (i + f.lang > b.length || (!vast && i + f.lang + 8 > b.length)) break;
      vast = true; uit.push({ duur: f.duur, data: b.subarray(i, i + f.lang) }); i += f.lang;
    }
    rest = b.slice(i); return uit;
  };
}

/** mis(): het lukt niet (meer) op deze manier; de speler gaat dan rechtstreeks naar de zender. */
export function maakBand(audio, url, mis) {
  const ms = new MediaSource(), adres = URL.createObjectURL(ms), stop = new AbortController();
  let sb = null, stukken = [], bytes = 0, eind = 0, laatst = null, dicht = false;
  const begin = () => stukken[0]?.t ?? 0, klaar = (fout) => { if (!dicht) { sluit(); if (fout) mis(); } };
  function sluit() { if (dicht) return; dicht = true; stop.abort(); stukken = []; URL.revokeObjectURL(adres); for (const n of ["timeupdate", "seeking", "waiting"]) audio.removeEventListener(n, voer); }

  /** Geeft de browser steeds de komende seconden, en haalt weg wat allang gespeeld is: hij onthoudt zelf maar weinig. */
  function voer() {
    if (dicht || !sb || sb.updating || ms.readyState !== "open" || !stukken.length) return;
    if (audio.currentTime < begin()) audio.currentTime = begin() + 0.1; // zo lang geleden dat het er niet meer is
    const nu = audio.currentTime, r = sb.buffered; let tot = nu, erin = false;
    for (let i = 0; i < r.length; i++) if (r.start(i) <= nu + 0.15 && r.end(i) > nu) { tot = r.end(i); erin = true; }
    try {
      if (r.length && r.start(0) < nu - 60) { laatst = null; sb.remove(0, nu - 30); return; }
      if (erin && tot - nu > VOORUIT) return;
      const s = erin ? stukken.find((x) => x.t >= tot - 0.15) : stukken.findLast((x) => x.t <= nu + 0.15); if (!s) return;
      if (laatst === null || Math.abs(laatst.t + laatst.duur - s.t) > 0.01) { sb.abort(); sb.timestampOffset = s.t; }
      laatst = s; sb.appendBuffer(s.data);
    } catch (e) { if (e.name === "QuotaExceededError" && nu > 6) { laatst = null; sb.remove(0, nu - 5); } else klaar(true); }
  }
  async function neemOp() {
    let aac = false, knip, wacht = [], duur = 0;
    for (let poging = 0; !dicht; ) {
      try {
        const r = await fetch(url, { signal: stop.signal, cache: "no-store", credentials: "same-origin" }), soort = SOORTEN[(r.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase()];
        if (!r.ok || !soort || !MediaSource.isTypeSupported(soort)) { r.body?.cancel(); throw new Error("niet zo"); }
        if (!sb) { if (ms.readyState !== "open") await new Promise((k) => ms.addEventListener("sourceopen", k, { once: true })); if (dicht) return; ms.duration = 1e6; sb = ms.addSourceBuffer(soort); sb.mode = "sequence"; sb.addEventListener("updateend", voer); }
        aac = soort === "audio/aac"; knip = knipper(aac);
        for (const lezer = r.body.getReader(); ;) {
          const { done, value } = await lezer.read(); if (done || dicht) break;
          for (const f of knip(value)) {
            wacht.push(f.data); duur += f.duur; if (duur < STUK) continue;
            const data = new Uint8Array(wacht.reduce((n, d) => n + d.length, 0)); let i = 0; for (const d of wacht) { data.set(d, i); i += d.length; }
            stukken.push({ t: eind, duur, data }); eind += duur; bytes += data.length; wacht = []; duur = 0; poging = 0;
            while (stukken.length > 1 && (bytes > MAX_BYTES || eind - begin() > MAX_TIJD)) bytes -= stukken.shift().data.length;
          }
          voer();
        }
      } catch { /* hieronder nog eens */ }
      // Even geen verbinding: opnieuw proberen terwijl je verder luistert naar wat er al is.
      if (dicht) return; if (!eind || ++poging > 6) return klaar(true);
      await new Promise((k) => setTimeout(k, 1000 * poging));
    }
  }
  for (const n of ["timeupdate", "seeking", "waiting"]) audio.addEventListener(n, voer);
  audio.src = adres; neemOp();
  return { sluit, begin, eind: () => eind };
}
