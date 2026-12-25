/**
 * Een hoofdstuk in bladzijden: de tekst loopt door kolommen naast elkaar en je ziet er steeds één (op een breed scherm twee).
 * Je plek is een teken in de tekst, geen bladzijde: met grotere letters of een ander scherm ben je dan nog op dezelfde zin.
 */
export function bladen(vak) {
  const tekst = document.createElement("div"); tekst.className = "boek-tekst"; vak.replaceChildren(tekst);
  let knopen = [], lengte = 0, stap = 1, aantal = 1, blad = 0;
  const TUSSEN = 40, rij = document.createRange(), links = () => tekst.getBoundingClientRect().left;
  const waar = (r) => Math.floor((r.left - links() + 2) / stap);
  /** De bladzijde van een letter, of null als die geen plaats inneemt (een spatie aan het eind van de regel). */
  const bladVan = (knoop, i) => { rij.setStart(knoop, i); rij.setEnd(knoop, Math.min(knoop.length, i + 1)); const r = rij.getClientRects()[0]; return r && (r.width || r.height) ? waar(r) : null; };
  const eerste = (k) => { for (let i = 0; i < k.knoop.length; i++) { const b = bladVan(k.knoop, i); if (b !== null) return b; } return 0; };
  /** Het eerste teken op een bladzijde. */
  function teken(b = blad) {
    if (b <= 0 || !knopen.length) return 0;
    let l = 0, h = knopen.length - 1; while (l < h) { const m = (l + h + 1) >> 1; if (eerste(knopen[m]) < b) l = m; else h = m - 1; }
    const k = knopen[l]; let van = 0, tot = k.knoop.length;
    while (van < tot) { const m = (van + tot) >> 1; let i = m, p = null; while (i < tot && (p = bladVan(k.knoop, i)) === null) i++; if (p === null || p >= b) tot = m; else van = i + 1; }
    return van < k.knoop.length ? k.van + van : knopen[l + 1]?.van ?? k.van;
  }
  const plaats = (t) => { let l = 0, h = knopen.length - 1; if (h < 0) return null; while (l < h) { const m = (l + h + 1) >> 1; if (knopen[m].van <= t) l = m; else h = m - 1; } return { knoop: knopen[l].knoop, i: Math.max(0, Math.min(knopen[l].knoop.length, t - knopen[l].van)) }; };
  function meet() {
    const breed = vak.clientWidth, n = breed > 860 ? 2 : 1; stap = breed + TUSSEN;
    tekst.style.columnWidth = `${(breed - TUSSEN * (n - 1)) / n}px`; tekst.style.columnGap = `${TUSSEN}px`; tekst.style.setProperty("--hoog", `${vak.clientHeight}px`);
    aantal = Math.max(1, Math.ceil((tekst.scrollWidth + TUSSEN) / stap - 0.05));
  }
  function ga(b, glijden = false) { blad = Math.max(0, Math.min(aantal - 1, b)); tekst.style.transition = glijden ? "transform .18s ease-out" : "none"; tekst.style.transform = `translateX(${-blad * stap}px)`; }
  return {
    tekst, ga, meet, teken, plaats,
    blad: () => blad, aantal: () => aantal, lengte: () => lengte,
    zet(el) {
      tekst.replaceChildren(...el.childNodes); knopen = []; lengte = 0;
      const loop = document.createTreeWalker(tekst, NodeFilter.SHOW_TEXT); for (let n; (n = loop.nextNode());) { if (/\S/.test(n.data)) knopen.push({ knoop: n, van: lengte }); lengte += n.length; }
      meet(); ga(0);
    },
    bladBij(t) { const p = plaats(t); if (!p) return 0; for (let i = p.i; i < p.knoop.length; i++) { const b = bladVan(p.knoop, i); if (b !== null) return b; } return eerste({ knoop: p.knoop }); },
    bladVanDeel: (el) => { const r = el.getClientRects()[0] ?? el.getBoundingClientRect(); return waar(r); },
    bereik(van, tot) { const a = plaats(van), b = plaats(tot); if (!a || !b) return null; const r = new Range(); try { r.setStart(a.knoop, a.i); r.setEnd(b.knoop, b.i); } catch { return null; } return r; },
    /** Het teken in het hoofdstuk bij een plek uit een selectie. */
    tekenVan(knoop, i) { const r = document.createRange(); r.setStart(tekst, 0); try { r.setEnd(knoop, i); } catch { return 0; } let n = 0; const loop = document.createTreeWalker(tekst, NodeFilter.SHOW_TEXT); for (let k; (k = loop.nextNode());) { if (k === knoop) return n + i; if (r.comparePoint(k, 0) > 0) break; n += k.length; } return n; },
  };
}
