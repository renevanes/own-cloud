import { expect, type Page } from "@playwright/test";
import { zonderIcoon } from "./keuzeicoon.js";
import { geraakt, vanDitVoorstel } from "./ditvoorstel.js";
import { onhoorbaar } from "./voorlezen.js";
/**
 * Zoekt tekst, knoppen en plaatjes die buiten hun kader vallen: over de rand van een kaart, knop of venster, afgeknipt zonder puntjes,
 * of buiten het scherm. Draait in de pagina (page.evaluate(buitenKader)) en gebruikt daarom niets van buiten de functie.
 * Een strook die je met je vinger opzij schuift (tabbladen, filters) mag langer zijn dan het scherm; een heel scherm of venster niet.
 * Een tekening waarop je inzoomt of iets versleept staat in VRIJ, net als een tekening die met opzet tot de rand van het scherm loopt.
 */
export function buitenKader(): string[] {
  const VRIJ = ".pdf-om, .pb-om, .viewer-media, .bw-vlak, .kaart-vlak, .vel, .boek-vak, .held-beeld";
  const uit = new Set<string>(), speling = 1.5;
  const naam = (e: Element) => e.tagName.toLowerCase() + (e.id ? `#${e.id}` : "") + (typeof e.className === "string" && e.className ? `.${e.className.trim().split(/\s+/).join(".")}` : "");
  const px = (s: string) => parseFloat(s) || 0;
  const zichtbaar = (e: Element) => (e as any).checkVisibility({ opacityProperty: true, visibilityProperty: true });
  // Alleen voor schermlezers: met opzet één pixel groot.
  const verborgen = (r: DOMRect, s: CSSStyleDeclaration) => r.width <= 1 || r.height <= 1 || s.clip === "rect(0px, 0px, 0px, 0px)";
  const kijk = (el: Element, vak: DOMRect, wat: string) => {
    let r = { left: vak.left, right: vak.right, top: vak.top, bottom: vak.bottom };
    const beeld = /^(IMG|CANVAS|VIDEO)$/.test(el.tagName);
    let los = false; // staat los van de opmaak (position: absolute): dan telt pas het kader waar het aan vastzit
    for (let e: Element | null = el; e && e !== document.documentElement; e = e.parentElement) {
      const s = getComputedStyle(e);
      if (s.display === "contents" || s.display === "inline") continue;
      const b = e.getBoundingClientRect();
      if (verborgen(b, s)) return;
      if (los && s.position === "static") continue;
      if (e !== el || wat.startsWith("tekst")) {
        const rand = ["Left", "Right"].some((k) => px((s as any)[`border${k}Width`]) > 0 && !/, 0\)$|transparent/.test((s as any)[`border${k}Color`]));
        const kader = rand || (s.backgroundColor !== "rgba(0, 0, 0, 0)" && e !== document.body) || s.boxShadow !== "none";
        const schuift = /auto|scroll/.test(s.overflowX), knipt = /hidden|clip/.test(s.overflowX);
        if (e.matches(VRIJ) || (beeld && knipt)) return;
        if (schuift && e.scrollHeight <= e.clientHeight + 1 && !e.matches("main, dialog, form, section, .tab")) return;
        if (knipt && s.textOverflow === "ellipsis") return;
        if ((s as any).webkitLineClamp !== "none") return;
        if (kader || knipt || schuift) {
          // Tot halverwege de binnenruimte van het kader mag; daarna plakt het tegen de rand.
          const l = b.left + (kader ? px(s.paddingLeft) / 2 : 0), re = b.right - (kader ? px(s.paddingRight) / 2 : 0);
          const over = Math.max(l - r.left, r.right - re), hoog = Math.max(b.top - r.top, r.bottom - b.bottom);
          if (over > speling) { uit.add(`${wat} steekt ${Math.round(over)} px opzij uit ${naam(e)}`); return; }
          if (hoog > 4 && s.overflowY === "visible" && kader) { uit.add(`${wat} steekt ${Math.round(hoog)} px boven of onder uit ${naam(e)}`); return; }
        }
        // Wat door een schuivend vak is weggeschoven, zie je daarbuiten niet.
        if (s.overflowY !== "visible") { r = { ...r, top: Math.max(r.top, b.top), bottom: Math.min(r.bottom, b.bottom) }; if (r.bottom <= r.top) return; }
      }
      if (s.position === "fixed") break;
      los = s.position === "absolute" ? true : s.position !== "static" ? false : los;
    }
    if (r.right <= 0) return; // met opzet weggezet, zoals "Naar de inhoud" voor het toetsenbord
    if (r.right > document.documentElement.clientWidth + speling || r.left < -speling) uit.add(`${wat} valt buiten het scherm`);
  };
  // Een open venster ligt over de pagina heen: dan telt alleen dat venster.
  const vensters = [...document.querySelectorAll("dialog:modal")], wortel = vensters.at(-1) ?? document.body;
  const loop = document.createTreeWalker(wortel, NodeFilter.SHOW_TEXT);
  for (let t = loop.nextNode(); t; t = loop.nextNode()) {
    const p = t.parentElement!, zin = t.nodeValue!.trim();
    if (!zin || p.closest("svg, script, style, option, textarea") || !zichtbaar(p)) continue;
    const bereik = document.createRange(); bereik.selectNodeContents(t);
    for (const r of bereik.getClientRects()) if (r.width > 1) kijk(p, r, `tekst "${zin.slice(0, 50)}" in ${naam(p)}`);
  }
  for (const k of wortel.querySelectorAll("button, a.btn, input, select, textarea, img, svg, video, canvas")) {
    if (!zichtbaar(k) || k.parentElement?.closest("svg")) continue;
    const r = k.getBoundingClientRect();
    if (r.width > 1 && r.height > 1) kijk(k, r, `${naam(k)}${k.textContent?.trim() ? ` "${k.textContent.trim().slice(0, 30)}"` : ""}`);
    // Een voorbeeld in een leeg veld moet je helemaal kunnen lezen.
    if (k instanceof HTMLInputElement && !k.value && /^(Bijv|For example|E\.g\.)/.test(k.placeholder)) {
      const s = getComputedStyle(k), pen = document.createElement("canvas").getContext("2d")!; pen.font = `italic ${s.fontWeight} ${s.fontSize} ${s.fontFamily}`;
      const over = pen.measureText(k.placeholder).width - (k.clientWidth - px(s.paddingLeft) - px(s.paddingRight));
      if (over > speling) uit.add(`voorbeeld "${k.placeholder}" is ${Math.round(over)} px te lang voor ${naam(k)}[name=${k.name}]`);
    }
  }
  return [...uit];
}
/** Maakt elke tekst ongeveer een derde langer, zoals een lange naam, een groot getal of een andere taal dat ook doet. Geeft terug hoe je dat weer ongedaan maakt. */
export function langereTekst(): () => void {
  const loop = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), alles: [Text, string][] = [];
  for (let t = loop.nextNode(); t; t = loop.nextNode()) if (/\p{L}{2}/u.test(t.nodeValue!) && !t.parentElement!.closest("svg, script, style, option, textarea, [contenteditable], .tabs, .brand")) alles.push([t as Text, t.nodeValue!]);
  for (const [t, was] of alles) { const w = was.trim().split(/\s+/); t.nodeValue = `${was.trimEnd()} ${w.slice(0, Math.ceil(w.length / 3)).join(" ")}${/\s$/.test(was) ? " " : ""}`; }
  return () => { for (const [t, was] of alles) t.nodeValue = was; };
}
/** Wacht tot er niets meer wordt opgehaald en het scherm even niet verandert. */
export const volgLaden = () => {
  const w = window as any, echt = w.fetch; let bezig = 0, laatst = performance.now();
  w.fetch = async (...a: unknown[]) => { bezig++; try { return await echt(...a); } finally { bezig--; laatst = performance.now(); } };
  document.addEventListener("DOMContentLoaded", () => new MutationObserver(() => { laatst = performance.now(); }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true }));
  w.stil = async () => { const einde = performance.now() + 3000; while (performance.now() < einde && (bezig || performance.now() - laatst < 70)) await new Promise((r) => setTimeout(r, 20)); };
  // De app houdt één uitklapblok open. Voor deze proef staan ze na elkaar en daarna allemaal tegelijk open.
  let vast = false; document.addEventListener("toggle", (e) => { if (vast) e.stopImmediatePropagation(); }, true);
  w.allesOpen = async () => {
    const dicht = () => [...document.querySelectorAll("details:not([open])")].filter((d: any) => d.querySelector("summary")?.checkVisibility()) as HTMLDetailsElement[], gehad = new Set<Element>();
    for (let d; (d = dicht().find((x) => !gehad.has(x))); ) { gehad.add(d); d.open = true; await new Promise((r) => setTimeout(r, 10)); }
    await w.stil(); vast = true;
    for (let over = dicht(); over.length; over = dicht()) for (const d of over) d.open = true;
    await new Promise((r) => setTimeout(r, 30)); vast = false;
  };
};
/** Zet lopende animaties op hun eind: een venster dat nog invloeit is doorzichtig en telt anders niet mee. */
const klaarMetBewegen = `for (const a of document.getAnimations()) try { a.finish(); } catch { /* draait eindeloos */ }`;
const iconen = `...(${zonderIcoon})((t) => (${vanDitVoorstel})(t, ${JSON.stringify(geraakt)}))`;
/** In de pagina: alles open, meten, en nog eens met langere tekst. Kijkt meteen of het ook zonder muis en met een schermlezer gaat (voorlezen.ts), en of elk kopje een icoon heeft (keuzeicoon.ts). Vraagt om `volgLaden` als beginscript. */
export const meet = `(async () => { await window.stil(); await window.allesOpen(); ${klaarMetBewegen} const kijk = ${buitenKader}, terug = (${langereTekst}); const gewoon = kijk(), klaar = terug(), langer = kijk(); klaar(); return [...(${onhoorbaar})(), ${iconen}, ...gewoon, ...langer.map((x) => "met langere tekst: " + x)]; })()`;
/** Opent een venster met deze knoppen, na elkaar gescheiden met ">>", meet het en doet het weer dicht. */
export async function meetVenster(page: Page, knoppen: string): Promise<string[]> {
  for (const k of knoppen.split(" >> ")) { await page.evaluate("window.stil()"); await page.locator(k).locator("visible=true").first().evaluate((e) => (e as HTMLElement).click(), null, { timeout: 10_000 }); }
  await expect(page.locator("dialog:modal").last(), `${knoppen} opent een venster`).toBeVisible({ timeout: 10_000 });
  const fout = await page.evaluate(meet) as string[];
  await page.evaluate(() => { for (const d of [...document.querySelectorAll("dialog:modal")].reverse()) (d as HTMLDialogElement).close(); });
  // Sluiten gaat een stap terug in de geschiedenis; komt die stap later, dan sluit hij het volgende venster.
  await page.waitForFunction(() => !history.state?.venster); await page.evaluate("window.stil()");
  return fout.map((x) => `venster ${knoppen}: ${x}`);
}
