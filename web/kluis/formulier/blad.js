/**
 * Een pdf met invulvelden openen en ingevuld teruggeven. Een echt formulier (met velden in de pdf) wordt door PDF.js ingevuld, zodat
 * het een gewoon formulier blijft. Op een plat formulier (reistoestemming) en voor een handtekening schrijven we op de bladzijde.
 * Een veld: { id, label, naam, soort: tekst | vink | radio | keuze | teken, blad, x, y, b, h (delen van de bladzijde), waarde, … }.
 */
import { opschrift, uitNaam } from "./velden.js";
import { alsBytes } from "./handtekening.js";
const MAX_BLADEN = 60;

export async function openPdf(bytes) {
  await import("/pdf/aanvulling.js"); const lib = await import("/pdf/pdf.min.mjs"); lib.GlobalWorkerOptions.workerSrc = "/pdf/worker.js";
  try { return await lib.getDocument({ data: bytes.slice(), useWasm: false, wasmUrl: "/pdf/", isEvalSupported: false }).promise; }
  catch (e) { throw new Error(e?.name === "PasswordException" ? "Deze pdf heeft een wachtwoord. Haal dat er eerst af." : "Deze pdf kan hier niet worden geopend"); }
}
/** De velden van een pdf, op volgorde van boven naar beneden. */
export async function veldenUit(doc) {
  const uit = [], groepen = new Map();
  for (let n = 1; n <= Math.min(doc.numPages, MAX_BLADEN); n++) {
    const p = await doc.getPage(n), vp = p.getViewport({ scale: 1 }), an = (await p.getAnnotations({ intent: "display" })).filter((a) => a.subtype === "Widget" && !a.hidden && !a.pushButton); if (!an.length) continue;
    const plek = (r) => { const [a, b] = vp.convertToViewportPoint(r[0], r[1]), [c, d] = vp.convertToViewportPoint(r[2], r[3]); return { x0: Math.min(a, c), y0: Math.min(b, d), x1: Math.max(a, c), y1: Math.max(b, d) }; };
    const teksten = (await p.getTextContent()).items.filter((t) => t.str?.trim()).map((t) => { const [x, y] = [t.transform[4], t.transform[5]]; return { tekst: t.str, ...plek([x, y - t.height * 0.2, x + t.width, y + t.height * 0.8]) }; });
    const bladVelden = [];
    for (const a of an) {
      const r = plek(a.rect), vakje = !!(a.checkBox || a.radioButton), soort = a.fieldType === "Sig" ? "teken" : a.radioButton ? "radio" : a.checkBox ? "vink" : a.fieldType === "Ch" ? "keuze" : "tekst", bij = opschrift(r, teksten, vakje), eigen = (a.alternativeText || "").trim();
      const basis = { id: a.id, naam: a.fieldName ?? "", vast: !!a.readOnly || !!a.password, verplicht: !!a.required, blad: n - 1, x: r.x0 / vp.width, y: r.y0 / vp.height, b: (r.x1 - r.x0) / vp.width, h: (r.y1 - r.y0) / vp.height, punt: vp.height };
      if (soort === "radio") {
        const g = groepen.get(a.fieldName); const optie = { id: a.id, naam: bij || String(a.buttonValue), waarde: String(a.buttonValue), blad: n - 1, x: basis.x, y: basis.y, b: basis.b, h: basis.h };
        if (g) { g.opties.push(optie); if (a.fieldValue === a.buttonValue) g.waarde = optie.waarde; continue; }
        const v = { ...basis, id: `groep:${a.fieldName}`, soort, label: eigen || uitNaam(a.fieldName) || bij, opties: [optie], waarde: a.fieldValue === a.buttonValue ? optie.waarde : "" }; groepen.set(a.fieldName, v); bladVelden.push(v); continue;
      }
      const w = Array.isArray(a.fieldValue) ? a.fieldValue[0] : a.fieldValue;
      bladVelden.push({ ...basis, soort, label: eigen || bij || uitNaam(a.fieldName) || "Veld", waarde: soort === "vink" ? !!w && w !== "Off" : soort === "teken" ? "" : w ?? "", max: a.maxLen || 0, lang: !!a.multiLine, opties: soort === "keuze" ? (a.options ?? []).map((o) => ({ naam: o.displayValue, waarde: o.exportValue })) : undefined, aan: a.exportValue });
    }
    bladVelden.sort((a, b) => (Math.abs(a.y - b.y) < 0.008 ? a.x - b.x : a.y - b.y)); uit.push(...bladVelden);
  }
  // Hetzelfde veld op meer plekken (zelfde naam) is er één om in te vullen.
  const namen = new Map(); for (const v of uit) { if (v.soort !== "tekst" || !v.naam) continue; const e = namen.get(v.naam); if (e) v.volgt = e.id; else namen.set(v.naam, v); }
  return uit;
}

const PER_PUNT = 3;
/** Tekst die niet in de gewone letter van een pdf past (Grieks, Turks) als plaatje. */
async function tekstPlaatje(tekst, maat) {
  const c = document.createElement("canvas"), x = c.getContext("2d"), f = `${maat * PER_PUNT}px Geist, sans-serif`; x.font = f; c.width = Math.ceil(x.measureText(tekst).width) + 4; c.height = Math.ceil(maat * PER_PUNT * 1.25);
  x.font = f; x.textBaseline = "middle"; x.fillText(tekst, 2, c.height / 2); return { png: alsBytes(c.toDataURL("image/png")), b: c.width / PER_PUNT, h: c.height / PER_PUNT };
}
/** Een plaatje passend in een vak, onderaan en links. */
async function inVak(data, v, B, H) {
  const i = new Image(); i.src = data; await i.decode(); const s = Math.min((v.b * B) / i.naturalWidth, (v.h * H) / i.naturalHeight), b = (i.naturalWidth * s) / B, h = (i.naturalHeight * s) / H;
  return { png: alsBytes(data), x: v.x, y: v.y + v.h - h, b, h };
}
/** De ingevulde pdf als bytes. `plat`: het formulier heeft zelf geen velden, dus alles wordt op de bladzijde geschreven. */
export async function ingevuld(bytes, doc, velden, plat) {
  let uit = bytes; const werk = new Map(), erbij = (blad, d) => { if (!werk.has(blad)) werk.set(blad, []); werk.get(blad).push(d); };
  if (!plat) {
    const vol = new Map(velden.map((v) => [v.id, v]));
    for (const v of velden) {
      const w = v.volgt ? vol.get(v.volgt).waarde : v.waarde; if (v.soort === "teken") continue;
      if (v.soort === "radio") { for (const o of v.opties) doc.annotationStorage.setValue(o.id, { value: o.waarde === w }); continue; }
      doc.annotationStorage.setValue(v.id, { value: v.soort === "vink" ? !!w : String(w ?? "") });
    }
    uit = await doc.saveDocument();
  }
  const { kanTekst, schrijf } = await import("/shared/pdfschrijven.js"), meet = document.createElement("canvas").getContext("2d");
  for (const v of velden) {
    if (!v.waarde || (!plat && v.soort !== "teken")) continue; const { width: B, height: H } = (await doc.getPage(v.blad + 1)).getViewport({ scale: 1 });
    if (v.soort === "teken") { erbij(v.blad, await inVak(v.waarde, v, B, H)); continue; }
    if (v.soort === "vink") { const m = Math.max(v.b * B, v.h * H) * 1.05; erbij(v.blad, { tekst: "X", maat: m, x: v.x + (v.b - (m * 0.667) / B) / 2, y: v.y + (v.h - (m * 1.2) / H) / 2, b: m / B, h: (m * 1.2) / H }); continue; }
    const delen = v.delen?.map(([dx, br, a, z]) => ({ x: v.x + dx / B, b: br / B, t: v.waarde.replace(/\s/g, "").slice(a, z) })) ?? [{ x: v.x, b: v.b, t: v.waarde }];
    for (const d of delen) {
      if (!d.t) continue; let maat = Math.min(9, v.h * H * 0.82); meet.font = `${maat * 10}px Helvetica, Arial, sans-serif`; const breed = meet.measureText(d.t).width / 10, past = d.b * B - 3; if (breed > past) maat = Math.max(4, (maat * past) / breed);
      const y = v.y + (v.h - (maat * 1.2) / H) / 2, x = d.x + 1.5 / B;
      if (kanTekst(d.t)) erbij(v.blad, { tekst: d.t, maat, x, y, b: d.b, h: (maat * 1.2) / H }); else { const p = await tekstPlaatje(d.t, maat); erbij(v.blad, { png: p.png, x, y: v.y + (v.h - p.h / H) / 2, b: p.b / B, h: p.h / H }); }
    }
  }
  return werk.size ? schrijf(uit, [...werk].map(([blad, dingen]) => ({ blad, dingen }))) : uit;
}
