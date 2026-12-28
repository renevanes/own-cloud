/**
 * Laat in een tekstvak zien waar anderen staan. Een tekstvak zegt zelf niet waar een letter op het scherm staat, dus ligt er een onzichtbare kopie van
 * de tekst precies overheen, waar we het wel aan kunnen vragen. Alleen als er iemand is, en niet bij een heel lange tekst.
 */
const LANG = 60_000;
const ZELFDE = ["font", "letterSpacing", "wordSpacing", "textIndent", "textTransform", "tabSize", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft"];

export function maakMeetypen(vak) {
  let laag = null, spiegel, lijst = [];
  function maak() {
    laag = document.createElement("div"); laag.className = "meetypen"; laag.setAttribute("aria-hidden", "true"); laag.dataset.geenIcoon = "";
    spiegel = document.createElement("div"); laag.append(spiegel); vak.after(laag);
    vak.addEventListener("scroll", schuif, { passive: true }); new ResizeObserver(teken).observe(vak);
  }
  const schuif = () => { if (lijst.length) spiegel.style.transform = `translateY(${-vak.scrollTop}px)`; };
  function teken() {
    if (!laag) return;
    laag.hidden = !lijst.length || vak.hidden; if (laag.hidden) return spiegel.replaceChildren();
    const stijl = getComputedStyle(vak), t = document.createTextNode(vak.value), r = document.createRange();
    for (const k of ZELFDE) spiegel.style[k] = stijl[k]; spiegel.style.lineHeight = stijl.lineHeight;
    Object.assign(laag.style, { left: `${vak.offsetLeft + vak.clientLeft}px`, top: `${vak.offsetTop + vak.clientTop}px`, width: `${vak.clientWidth}px`, height: `${vak.clientHeight}px` });
    // Een leeg teken aan het eind: zonder dat heeft een lege laatste regel geen plek.
    spiegel.replaceChildren(t, document.createTextNode("\u200b")); const nul = spiegel.getBoundingClientRect(), zoom = nul.width / spiegel.offsetWidth || 1, erop = [];
    const vlak = (soort, x) => { const e = document.createElement("i"); e.className = soort; Object.assign(e.style, { left: `${(x.left - nul.left) / zoom}px`, top: `${(x.top - nul.top) / zoom}px`, height: `${x.height / zoom}px` }); return e; };
    for (const m of lijst) {
      const max = t.length, van = Math.min(m.van, max), tot = Math.min(m.tot, max);
      if (van !== tot) { r.setStart(t, Math.min(van, tot)); r.setEnd(t, Math.max(van, tot)); for (const x of [...r.getClientRects()].slice(0, 60)) { const e = vlak("keuze", x); e.style.width = `${x.width / zoom}px`; erop.push(e); } }
      if (tot === max) r.setStart(spiegel.childNodes[1], 0), r.setEnd(spiegel.childNodes[1], 1); else { r.setStart(t, tot); r.setEnd(t, tot + 1); }
      const x = r.getClientRects()[0]; if (!x) continue;
      const e = vlak("cursor", x), naam = document.createElement("b"); naam.textContent = m.naam; if ((x.top - nul.top) / zoom < 22) naam.className = "onder"; if ((x.left - nul.left) / nul.width > 0.6) naam.classList.add("links"); if (m.vers) e.classList.add("vers"); e.append(naam); erop.push(e);
    }
    spiegel.append(...erop); schuif();
  }
  return {
    /** Wie waar staat: [{ naam, van, tot, vers }]. Leeg = niemand. */
    toon(nieuw) { lijst = vak.value.length > LANG ? [] : nieuw; if (!laag && lijst.length) maak(); teken(); },
  };
}

/** Eén regel over wie er meedoen. Leeg als je alleen bent. */
export function wieErZijn(mensen) {
  const namen = [...new Set(mensen.filter((m) => !m.zelf).map((m) => m.naam))], typt = mensen.find((m) => m.typt && !m.zelf);
  if (typt) return `${typt.naam} typt…`;
  if (namen.length > 2) return `${namen[0]}, ${namen[1]} en anderen lezen mee`;
  if (namen.length === 2) return `${namen[0]} en ${namen[1]} lezen mee`;
  if (namen.length) return `${namen[0]} leest mee`;
  return mensen.length ? "Ook open op een ander toestel van jou" : "";
}
