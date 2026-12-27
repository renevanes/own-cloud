/** Opnemen met de microfoon, en elke opname omzetten naar wat het spraakmodel wil: 16.000 metingen per seconde, mono, 16 bits. */
const HZ = 16_000;

export async function neemOp() {
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error("Dit apparaat of deze browser kan niet opnemen.");
  let stroom;
  try { stroom = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false, noiseSuppression: true, autoGainControl: true } }); }
  catch (e) { throw new Error(e.name === "NotFoundError" ? "Er is geen microfoon gevonden." : "Je toestel geeft de microfoon niet vrij. Sta de microfoon toe voor deze app of website."); }
  const rec = new MediaRecorder(stroom, { audioBitsPerSecond: 32_000 }), stukken = []; let scherm = null;
  rec.ondataavailable = (e) => { if (e.data.size) stukken.push(e.data); }; rec.start(5000);
  navigator.wakeLock?.request("screen").then((s) => { if (rec.state === "inactive") s.release(); else scherm = s; }).catch(() => {});
  return { begin: Date.now(), stop: () => new Promise((klaar) => {
    const af = () => { stroom.getTracks().forEach((t) => t.stop()); scherm?.release().catch(() => {}); klaar(new Blob(stukken, { type: rec.mimeType || "audio/webm" })); };
    if (rec.state === "inactive") af(); else { rec.onstop = af; rec.stop(); }
  }) };
}

/** Elk geluid dat de browser kent. Geeft een ArrayBuffer met kale metingen. */
export async function naarGeluid(blob) {
  let g;
  try { g = await new OfflineAudioContext(1, 1, HZ).decodeAudioData(await blob.arrayBuffer()); }
  catch { throw new Error("Dit bestand is geen geluid dat je browser kent. Gebruik een mp3-, m4a-, wav- of ogg-bestand."); }
  const kanalen = Array.from({ length: g.numberOfChannels }, (_, i) => g.getChannelData(i)), uit = new Int16Array(g.length);
  for (let i = 0; i < uit.length; i++) { let s = 0; for (const k of kanalen) s += k[i]; uit[i] = Math.max(-1, Math.min(1, s / kanalen.length)) * 32767; }
  if (!uit.length) throw new Error("Deze opname is leeg.");
  return uit.buffer;
}
