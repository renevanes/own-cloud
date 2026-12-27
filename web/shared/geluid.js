/**
 * Luisteren met de microfoon. `luister(perStuk)` geeft { hz, stop() } terug en roept perStuk(Float32Array) aan met mono geluid tussen -1 en 1.
 * Alles gebeurt op het toestel; wat je met de stukjes doet, bepaalt het onderdeel.
 */
export async function luister(perStuk, { hz = 22_050, ruw = true } = {}) {
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) throw new Error("Dit apparaat of deze browser kan hier niet meeluisteren.");
  let stroom;
  try { stroom = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: !ruw, noiseSuppression: !ruw, autoGainControl: !ruw } }); }
  catch (e) { throw new Error(e.name === "NotFoundError" ? "Er is geen microfoon gevonden." : "Je toestel geeft de microfoon niet vrij. Sta de microfoon toe voor deze app of website."); }
  const sluit = () => stroom.getTracks().forEach((t) => t.stop()); let ctx;
  try {
    // Firefox kan een microfoon niet aan een andere snelheid koppelen; dan nemen we die van het toestel zelf.
    try { ctx = new AudioContext({ sampleRate: hz }); ctx.createMediaStreamSource(stroom); } catch { await ctx?.close(); ctx = new AudioContext(); }
    await ctx.audioWorklet.addModule("/shared/geluidswerk.js"); await ctx.resume();
    const bron = ctx.createMediaStreamSource(stroom), werk = new AudioWorkletNode(ctx, "doorgeven", { numberOfOutputs: 1 }), stil = ctx.createGain(); stil.gain.value = 0;
    werk.port.onmessage = (e) => perStuk(e.data); bron.connect(werk).connect(stil).connect(ctx.destination);
  } catch (e) { sluit(); await ctx?.close().catch(() => {}); throw e; }
  return { hz: ctx.sampleRate, stop: async () => { sluit(); await ctx.close().catch(() => {}); } };
}
/** Losse stukjes samen tot één wav-bestand (16 bits, mono). */
export function wav(stukken, hz) {
  const n = stukken.reduce((s, x) => s + x.length, 0), uit = new DataView(new ArrayBuffer(44 + n * 2)), tekst = (p, s) => [...s].forEach((c, i) => uit.setUint8(p + i, c.charCodeAt(0)));
  tekst(0, "RIFF"); uit.setUint32(4, 36 + n * 2, true); tekst(8, "WAVEfmt "); uit.setUint32(16, 16, true); uit.setUint16(20, 1, true); uit.setUint16(22, 1, true);
  uit.setUint32(24, hz, true); uit.setUint32(28, hz * 2, true); uit.setUint16(32, 2, true); uit.setUint16(34, 16, true); tekst(36, "data"); uit.setUint32(40, n * 2, true);
  let p = 44; for (const s of stukken) for (const x of s) { uit.setInt16(p, Math.max(-1, Math.min(1, x)) * 32767, true); p += 2; }
  return new Uint8Array(uit.buffer);
}
/** Terug naar een lagere snelheid, zodat een opname van een toestel met 48.000 metingen per seconde niet te groot wordt. */
export function lager(stukken, van, naar) {
  if (van <= naar) return { stukken, hz: van };
  const stap = Math.ceil(van / naar), alles = new Float32Array(stukken.reduce((s, x) => s + x.length, 0)); let p = 0; for (const s of stukken) { alles.set(s, p); p += s.length; }
  const uit = new Float32Array(Math.floor(alles.length / stap)); for (let i = 0; i < uit.length; i++) { let som = 0; for (let j = 0; j < stap; j++) som += alles[i * stap + j]; uit[i] = som / stap; }
  return { stukken: [uit], hz: Math.round(van / stap) };
}
export function naarBase64(b) { let s = ""; for (let i = 0; i < b.length; i += 32_768) s += String.fromCharCode(...b.subarray(i, i + 32_768)); return btoa(s); }
