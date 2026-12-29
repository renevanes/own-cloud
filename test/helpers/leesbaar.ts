/** Draait in de pagina: welke zichtbare tekst te weinig afsteekt van wat er echt achter staat. Voor een stijl of thema op een echt scherm. */
import type { Page } from "@playwright/test";

/**
 * Loopt langs elke zichtbare tekst en telt de vlakken erachter op, tot het eerste dichte vlak. Staat er een verloop of plaatje achter, dan telt daarvan
 * elke kleur die erin staat (een plaatje van lijnen niet). Uitgeschakelde knoppen en wat bedekt is tellen niet mee.
 */
export const onleesbaar = (page: Page, eis = 4.5) => page.evaluate((eis) => {
  type Kleur = [number, number, number, number];
  const lees = (tekst: string): Kleur[] => [...tekst.matchAll(/color\(srgb ([^)]+)\)|rgba?\(([^)]+)\)/g)].map((m) => { const [r, g, b, a = 1] = (m[1] ?? m[2]).split(/[\s,/]+/).filter(Boolean).map(Number), x = m[1] ? 255 : 1; return [r * x, g * x, b * x, a]; });
  const over = (boven: Kleur, onder: Kleur): Kleur => [0, 1, 2].map((i) => boven[i] * boven[3] + onder[i] * (1 - boven[3])).concat(1) as Kleur;
  const licht = (k: Kleur) => { const [r, g, b] = k.slice(0, 3).map((n) => { const s = n / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const contrast = (a: Kleur, b: Kleur) => { const [x, y] = [licht(a), licht(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
  /** De kleuren die achter dit element kunnen staan. */
  function achter(el: Element | null): Kleur[] {
    if (!el) return [[255, 255, 255, 1]];
    // De lucht boven Vandaag (web/stukken/lucht.js) ligt op de telefoon achter de hele app. De gloed van de zon meet test/browser/opbouw.spec.ts op het beeld zelf.
    if (el.matches("#app[data-lucht]") && !document.querySelector<HTMLElement>("#tab-vandaag")!.hidden && innerWidth <= 900) return ["--lucht-boven", "--lucht-midden"].map((n) => { const k = parseInt(getComputedStyle(el).getPropertyValue(n).trim().slice(1), 16); return [k >> 16, (k >> 8) & 255, k & 255, 1] as Kleur; });
    // Het licht achter alle schermen (`achter` in stijl.json) ligt in lagen: hier telt alleen de dichte onderste, de gloed erop meet test/browser/stijldag.spec.ts op het beeld zelf.
    if (el === document.body && document.querySelector("#app[data-licht]")) return lees(getComputedStyle(el).backgroundImage).filter((k) => k[3] === 1);
    const s = getComputedStyle(el), verloop = lees(s.backgroundImage.replace(/url\("[^"]*"\)/g, "")).filter((k) => k[3] > 0), vlak = lees(s.backgroundColor).filter((k) => k[3] > 0);
    const eigen = verloop.length ? verloop : vlak; if (!eigen.length) return achter(el.parentElement);
    if (eigen.every((k) => k[3] === 1)) return eigen;
    const onder = verloop.length && vlak[0]?.[3] === 1 ? vlak : achter(el.parentElement); return eigen.flatMap((k) => onder.map((o) => over(k, o))).slice(0, 24);
  }
  const uit = new Set<string>(), loop = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (loop.nextNode()) {
    const t = loop.currentNode as Text, el = t.parentElement!, tekst = t.data.trim(); if (!tekst || /^(SCRIPT|STYLE|TEMPLATE|OPTION)$/.test(el.tagName) || el.closest(":disabled, [aria-disabled=true], [aria-hidden=true]")) continue;
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
    const r = document.createRange(); r.selectNodeContents(t); const d = r.getBoundingClientRect(), x = d.x + Math.min(d.width / 2, 20), y = d.y + d.height / 2; if (d.width < 2 || d.height < 2) continue;
    const top = document.elementFromPoint(x, y); if (!top || !(top === el || el.contains(top) || top.contains(el))) continue;
    // Een tekening ligt achter de tekst zonder zijn ouder te zijn; daar gelden de kleuren van de stijl voor (--held-inkt op --held).
    const inkt = lees(el.namespaceURI?.endsWith("svg") ? getComputedStyle(el).fill : getComputedStyle(el).color)[0]; if (!inkt) continue;
    const c = Math.min(...achter(el).map((v) => contrast(over(inkt, v), v))), css = getComputedStyle(el), groot = parseFloat(css.fontSize) >= 24 || parseFloat(css.fontSize) >= 18.6 && Number(css.fontWeight) >= 700;
    if (c < (groot ? Math.min(3, eis) : eis) - 0.02) uit.add(`"${tekst.slice(0, 30)}" ${c.toFixed(2)} (${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? `.${el.className.trim().replace(/\s+/g, ".")}` : ""}${el.id ? `#${el.id}` : ""})`);
  }
  return [...uit];
}, eis);
