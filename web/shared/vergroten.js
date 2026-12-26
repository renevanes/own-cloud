/**
 * Vergroten wat je bekijkt of bewerkt: knijpen met twee vingers, Ctrl of een trackpad met het wiel, en de knoppen − en +. Het scherm
 * tekent zelf: `zet(k)` maakt de inhoud k keer zo groot als passend, en wij schuiven `om` zo dat het punt onder je vingers blijft staan.
 *
 * `om` is het vak dat schuift, `inhoud()` het element erin. `begin()` komt zodra er een tweede vinger bij is: breek dan af wat de eerste deed.
 */
const STAP = 1.5;
export function vergroten(om, { inhoud, zet, begin, max = 6, kan = () => true }) {
  let k = 1, greep = null;
  const balk = document.createElement("div"); balk.className = "vergroot"; balk.dataset.geenIcoon = ""; balk.setAttribute("role", "group"); balk.setAttribute("aria-label", "Vergroten");
  balk.innerHTML = `<button type="button" data-keer="min" aria-label="Kleiner">−</button><button type="button" data-keer="plus" aria-label="Groter">+</button>`;
  const stand = () => { balk.querySelector("[data-keer=min]").disabled = k <= 1; balk.querySelector("[data-keer=plus]").disabled = k >= max; om.dataset.vergroot = k > 1 ? "1" : ""; };

  function naar(nieuw, x, y) {
    nieuw = Math.max(1, Math.min(max, nieuw)); if (Math.abs(nieuw - 1) < 0.04) nieuw = 1; if (nieuw === k) return;
    const vak = om.getBoundingClientRect(); x ??= vak.left + om.clientWidth / 2; y ??= vak.top + om.clientHeight / 2;
    const a = inhoud().getBoundingClientRect(), fx = (x - a.left) / a.width, fy = (y - a.top) / a.height; k = nieuw; zet(k); stand();
    const b = inhoud().getBoundingClientRect(); om.scrollLeft += b.left + fx * b.width - x; om.scrollTop += b.top + fy * b.height - y;
  }
  const meet = ({ touches: [a, b] }) => ({ ver: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });
  om.addEventListener("touchstart", (e) => { if (e.touches.length !== 2 || !kan()) { greep = null; return; } if (e.cancelable) e.preventDefault(); begin?.(); greep = { ...meet(e), k }; }, { passive: false });
  om.addEventListener("touchmove", (e) => {
    if (!greep || e.touches.length !== 2) return; if (e.cancelable) e.preventDefault(); const nu = meet(e);
    om.scrollLeft -= nu.x - greep.x; om.scrollTop -= nu.y - greep.y; greep.x = nu.x; greep.y = nu.y; naar(greep.k * nu.ver / greep.ver, nu.x, nu.y);
  }, { passive: false });
  for (const s of ["touchend", "touchcancel"]) om.addEventListener(s, (e) => { if (e.touches.length < 2) greep = null; });
  om.addEventListener("wheel", (e) => { if (!e.ctrlKey || !kan()) return; e.preventDefault(); naar(k * Math.exp(-e.deltaY / 200), e.clientX, e.clientY); }, { passive: false });
  balk.onclick = (e) => { const r = e.target.closest("[data-keer]")?.dataset.keer; if (r) naar(r === "plus" ? k * STAP : k / STAP); };
  stand();
  return { balk, naar, get k() { return k; }, get knijpt() { return !!greep; }, passend() { k = 1; stand(); } };
}

/** Een foto die je bekijkt: knijpen, dubbeltikken, of Ctrl met het wiel. `vak` toont één <img>; komt er een andere foto, dan begint hij weer passend. */
export function vergrootFoto(vak) {
  const foto = () => vak.querySelector(":scope > img");
  const zet = (k) => { const i = foto(), f = Math.min(vak.clientWidth / i.naturalWidth, vak.clientHeight / i.naturalHeight, 1) * k; i.style.cssText = k === 1 ? "" : `width:${i.naturalWidth * f}px;height:${i.naturalHeight * f}px;max-width:none;max-height:none`; };
  const v = vergroten(vak, { inhoud: foto, zet, max: 8, kan: () => !!foto()?.naturalWidth });
  vak.addEventListener("dblclick", (e) => { if (foto()?.naturalWidth) v.naar(v.k > 1 ? 1 : 2.5, e.clientX, e.clientY); });
  new MutationObserver(() => v.passend()).observe(vak, { childList: true }); return v;
}
