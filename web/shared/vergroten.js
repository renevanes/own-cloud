/**
 * Vergroten wat je bekijkt of bewerkt: knijpen met twee vingers, Ctrl of een trackpad met het wiel (met `wiel` ook zonder Ctrl), en de
 * knoppen −, + en ertussen hoe groot het nu is (100% is passend; een klik erop maakt het weer passend). Het scherm
 * tekent zelf: `zet(k)` maakt de inhoud k keer zo groot als passend, en wij schuiven `om` zo dat het punt onder je vingers blijft staan.
 *
 * `om` is het vak dat schuift, `inhoud()` het element erin. `begin()` komt zodra er een tweede vinger bij is: breek dan af wat de eerste deed.
 */
const STAP = 1.5;
export function vergroten(om, { inhoud, zet, begin, max = 6, kan = () => true, wiel = false }) {
  let k = 1, greep = null;
  const balk = document.createElement("div"); balk.className = "vergroot"; balk.dataset.geenIcoon = ""; balk.setAttribute("role", "group"); balk.setAttribute("aria-label", "Vergroten");
  balk.innerHTML = `<button type="button" data-keer="min" aria-label="Kleiner">−</button><button type="button" data-keer="passend" aria-label="Weer passend maken">100%</button><button type="button" data-keer="plus" aria-label="Groter">+</button>`;
  const stand = () => { const p = balk.querySelector("[data-keer=passend]"); p.disabled = k === 1; p.textContent = `${Math.round(k * 100)}%`; p.setAttribute("aria-label", `${p.textContent}, weer passend maken`); balk.querySelector("[data-keer=min]").disabled = k <= 1; balk.querySelector("[data-keer=plus]").disabled = k >= max; om.dataset.vergroot = k > 1 ? "1" : ""; };

  /** Bij grotere letters (weergave.js) is de hele pagina vergroot: de muis en getBoundingClientRect tellen dan anders dan scrollLeft. */
  const schaal = () => om.getBoundingClientRect().width / om.offsetWidth || 1;
  const schuif = (dx, dy) => { const s = schaal(); om.scrollLeft += dx / s; om.scrollTop += dy / s; };
  function naar(nieuw, x, y) {
    nieuw = Math.max(1, Math.min(max, nieuw)); if (Math.abs(nieuw - 1) < 0.04) nieuw = 1; if (nieuw === k) return;
    const vak = om.getBoundingClientRect(); x ??= vak.left + vak.width / 2; y ??= vak.top + vak.height / 2;
    const a = inhoud().getBoundingClientRect(), fx = (x - a.left) / a.width, fy = (y - a.top) / a.height; k = nieuw; zet(k); stand();
    const b = inhoud().getBoundingClientRect(); schuif(b.left + fx * b.width - x, b.top + fy * b.height - y);
  }
  const meet = ({ touches: [a, b] }) => ({ ver: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });
  om.addEventListener("touchstart", (e) => { if (e.touches.length !== 2 || !kan()) { greep = null; return; } if (e.cancelable) e.preventDefault(); begin?.(); greep = { ...meet(e), k }; }, { passive: false });
  om.addEventListener("touchmove", (e) => {
    if (!greep || e.touches.length !== 2) return; if (e.cancelable) e.preventDefault(); const nu = meet(e);
    schuif(greep.x - nu.x, greep.y - nu.y); greep.x = nu.x; greep.y = nu.y; naar(greep.k * nu.ver / greep.ver, nu.x, nu.y);
  }, { passive: false });
  for (const s of ["touchend", "touchcancel"]) om.addEventListener(s, (e) => { if (e.touches.length < 2) greep = null; });
  om.addEventListener("wheel", (e) => { if (!(e.ctrlKey || wiel) || !kan()) return; e.preventDefault(); naar(k * Math.exp(-e.deltaY * (e.deltaMode ? 33 : 1) / (e.ctrlKey ? 200 : 400)), e.clientX, e.clientY); }, { passive: false });
  balk.onclick = (e) => { const r = e.target.closest("[data-keer]")?.dataset.keer; if (r) naar(r === "passend" ? 1 : r === "plus" ? k * STAP : k / STAP); };
  stand();
  return { balk, naar, schaal, get k() { return k; }, get knijpt() { return !!greep; }, passend() { k = 1; stand(); } };
}

/**
 * Een foto die je bekijkt: knijpen, dubbeltikken, het wiel, de knoppen, de toetsen + − en 0, en vergroot verslepen met de muis. `vak` toont één
 * <img>; komt er een andere foto, dan begint hij weer passend. `scherper(img)` komt als de foto groter staat dan hij scherp is.
 */
export function vergrootFoto(vak, scherper) {
  const foto = () => vak.querySelector(":scope > img"), venster = vak.closest("dialog"), om = document.createElement("div"); om.className = "viewer-om";
  const zet = (k) => {
    const i = foto(), f = Math.min(vak.clientWidth / i.naturalWidth, vak.clientHeight / i.naturalHeight, 1) * k; i.style.cssText = k === 1 ? "" : `width:${i.naturalWidth * f}px;height:${i.naturalHeight * f}px;max-width:none;max-height:none`;
    if (k > 1 && f * devicePixelRatio > 1.1) scherper?.(i);
  };
  const v = vergroten(vak, { inhoud: foto, zet, max: 8, kan: () => !!foto()?.naturalWidth, wiel: true }), kan = () => !!foto()?.naturalWidth;
  vak.replaceWith(om); om.append(vak, v.balk); v.balk.addEventListener("click", (e) => { if (!kan()) e.stopImmediatePropagation(); }, true);
  vak.addEventListener("dblclick", (e) => { if (kan()) v.naar(v.k > 1 ? 1 : 2.5, e.clientX, e.clientY); });
  vak.addEventListener("dragstart", (e) => e.preventDefault());
  vak.addEventListener("pointerdown", (e) => {
    if (e.pointerType !== "mouse" || e.button || v.k === 1 || !kan()) return; const { clientX: x, clientY: y } = e, { scrollLeft, scrollTop } = vak, s = v.schaal(); vak.setPointerCapture(e.pointerId);
    vak.onpointermove = (m) => { vak.scrollLeft = scrollLeft + (x - m.clientX) / s; vak.scrollTop = scrollTop + (y - m.clientY) / s; }; vak.onpointerup = vak.onpointercancel = () => { vak.onpointermove = null; };
  });
  venster?.addEventListener("keydown", function toets(e) {
    if (!vak.isConnected) return venster.removeEventListener("keydown", toets);
    const n = { "+": v.k * STAP, "=": v.k * STAP, "-": v.k / STAP, 0: 1 }[e.key]; if (!n || e.ctrlKey || e.metaKey || e.altKey || !kan() || e.target.closest("input, textarea, select, [contenteditable]")) return;
    e.preventDefault(); v.naar(n);
  });
  new MutationObserver(() => v.passend()).observe(vak, { childList: true }); return v;
}
