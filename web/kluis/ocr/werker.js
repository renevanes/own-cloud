/**
 * Tekst en de strook van een identiteitsbewijs lezen, buiten het scherm om zodat dat blijft werken. Alles staat in de kluis zelf
 * (Tesseract als wasm, met het kleine Engelse model); er is geen netwerk bij nodig en er gaat niets naar buiten of naar een logboek.
 * Bericht: { id, wat: "strook" | "tekst", beeld: { p, w, h }, modus, tekens }.
 */
/* global TesseractCore */
importScripts("./tesseract-core-simd-lstm.js");
let motor = null;
async function start() {
  const T = await TesseractCore({ locateFile: (f) => new URL(f, self.location.href).href, print() {}, printErr() {} });
  const r = await fetch("./eng.traineddata"); if (!r.ok) throw new Error("model");
  T.FS.writeFile("/eng.traineddata", new Uint8Array(await r.arrayBuffer()));
  const api = new T.TessBaseAPI(); if (api.Init("/", "eng", 1) !== 0) throw new Error("model"); // 1 = alleen LSTM
  api.SetVariable("user_defined_dpi", "300"); return { T, api };
}
async function tekst({ p, w, h }, modus = 3, tekens = "") {
  const { T, api } = await (motor ??= start().catch((e) => { motor = null; throw e; }));
  api.SetVariable("tessedit_char_whitelist", tekens); api.SetPageSegMode(modus);
  const kop = new TextEncoder().encode(`P5\n${w} ${h}\n255\n`), pgm = new Uint8Array(kop.length + p.length); pgm.set(kop); pgm.set(p, kop.length);
  T.FS.writeFile("/input", pgm);
  try {
    if (api.SetImageFile(1, 0) === 1) throw new Error("beeld"); api.Recognize(null);
    // Per woord: niveau, blad, blok, alinea, regel, woord, links, boven, breed, hoog, zekerheid, tekst
    const regels = new Map();
    for (const r of api.GetTSVText(0).split("\n")) {
      const v = r.split("\t"); if (v[0] !== "5" || !v[11]?.trim()) continue;
      const [x, y, b, l] = v.slice(6, 10).map(Number), k = v.slice(1, 5).join("."); if (!regels.has(k)) regels.set(k, []);
      regels.get(k).push({ tekst: v[11].trim(), zeker: +v[10], x0: x, y0: y, x1: x + b, y1: y + l });
    }
    return [...regels.values()].map((w) => ({ tekst: w.map((x) => x.tekst).join(" "), zeker: w.reduce((s, x) => s + x.zeker, 0) / w.length, x0: Math.min(...w.map((x) => x.x0)), y0: Math.min(...w.map((x) => x.y0)), x1: Math.max(...w.map((x) => x.x1)), y1: Math.max(...w.map((x) => x.y1)), woorden: w }));
  } finally { T.FS.unlink("/input"); api.Clear?.(); }
}
self.onmessage = async ({ data: { id, wat, beeld, modus, tekens } }) => {
  try { self.postMessage({ id, uit: wat === "strook" ? naarBericht((await import("../lezen/strookbeeld.js")).leesStrook(beeld)) : await tekst(beeld, modus, tekens) }); }
  catch (e) { self.postMessage({ id, fout: String(e?.message ?? e) }); }
};
/** Een Lezing is een klasse met een vorm; alleen de kale gegevens gaan terug (lezer.js maakt er weer een Lezing van). */
const naarBericht = (l) => l && { vorm: l.vorm.naam, tekst: l.tekst, kosten: l.afwijking * l.vorm.regels * l.vorm.lengte, verbeterd: [...l.verbeterd], kwart: l.kwart, vlak: l.vlak };
