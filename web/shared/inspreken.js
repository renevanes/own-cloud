import { luister } from "./geluid.js";

/**
 * Een korte vraag inspreken. Geeft { stop(), weg() } terug: stop() levert het geluid zoals het spraakmodel het wil (Int16Array, 16.000
 * metingen per seconde), weg() gooit het weg. bij({ niveau, ms }) komt een paar keer per seconde. klaar(gehoord) komt één keer, als je
 * uitgesproken bent, er te lang niets te horen was of de twee minuten om zijn.
 */
const HZ = 16_000, MAX = 120_000, NIETS = 10_000;

/** Hoe hard een stukje is: 0 = stil (-60 dB of minder), 1 = hard (-12 dB). */
export function niveau(stuk) {
  let som = 0; for (const x of stuk) som += x * x;
  const rms = Math.sqrt(som / (stuk.length || 1)); return rms ? Math.max(0, Math.min(1, (20 * Math.log10(rms) + 60) / 48)) : 0;
}

/** Hoort of je uitgesproken bent. Past zich aan het geruis van de kamer aan; een tik of klik telt niet als praten. */
export function uitgesproken(stilte = 2000) {
  let vloer = 0.3, praat = 0, stil = 0, tijd = 0;
  return (n, ms) => {
    tijd += ms; vloer = n < vloer ? n : Math.min(0.5, vloer + ms * 0.00002);
    if (n > Math.max(0.22, vloer + 0.16)) { praat += ms; stil = 0; } else stil += ms;
    const gehoord = praat >= 300;
    return { gehoord, klaar: tijd >= MAX || (gehoord ? stil >= stilte : tijd >= NIETS) };
  };
}

/** Naar 16.000 metingen per seconde: eerst middelen, zodat hoge tonen niet als ruis terugkomen, dan ertussenin schatten. */
export function naar16k(stukken, hz) {
  const alles = new Float32Array(stukken.reduce((s, x) => s + x.length, 0)); let p = 0; for (const s of stukken) { alles.set(s, p); p += s.length; }
  const stap = hz / HZ, uit = new Int16Array(Math.floor(alles.length / stap)), breed = Math.max(1, Math.round(stap));
  const gemiddeld = (i) => { let som = 0, n = 0; for (let j = i; j < i + breed && j < alles.length; j++) { som += alles[j]; n++; } return n ? som / n : 0; };
  for (let i = 0; i < uit.length; i++) { const plek = i * stap, voor = Math.floor(plek), deel = plek - voor; uit[i] = Math.max(-1, Math.min(1, gemiddeld(voor) * (1 - deel) + (deel ? gemiddeld(voor + 1) * deel : 0))) * 32767; }
  return uit;
}

export async function spreekIn({ bij, klaar }) {
  const stukken = [], hoor = uitgesproken(); let hz = HZ, ms = 0, af = false;
  dispatchEvent(new CustomEvent("geluid", { detail: "inspreken" })); // wat er speelt gaat op pauze, anders verstaat het model dat
  const mic = await luister((stuk) => {
    if (af) return;
    const duur = stuk.length / hz * 1000, n = niveau(stuk); ms += duur; stukken.push(stuk); bij({ niveau: n, ms });
    const h = hoor(n, duur); if (h.klaar) { af = true; klaar(h.gehoord); }
  }, { hz: HZ, ruw: false });
  hz = mic.hz;
  return { stop: async () => { af = true; await mic.stop(); return naar16k(stukken, hz); }, weg: () => { af = true; return mic.stop(); } };
}
