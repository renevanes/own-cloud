/** Je handtekening: één keer tekenen met je vinger, daarna versleuteld in de kluis (item met soort "stam", type "handtekening"). */
export const bewaard = (k) => k.items().find((i) => i.soort === "stam" && i.type === "handtekening") ?? null;
export const alsBytes = (data) => Uint8Array.from(atob(data.split(",")[1]), (c) => c.charCodeAt(0));

/** Laat tekenen en bewaart. Geeft de handtekening als data-adres (png, doorzichtig), of null. */
export function teken(k) {
  return new Promise((klaar) => {
    k.venster(`<h2>Teken je handtekening</h2><canvas class="tekenvak" width="840" height="300" aria-label="Tekenvak"></canvas><p class="muted">Hij wordt versleuteld in je kluis bewaard, voor de volgende keer.</p><p class="fout" role="alert"></p><div class="rij"><button type="button" class="grow" id="leeg">Opnieuw</button><button type="button" class="primary grow" id="goed">Bewaren</button></div>`);
    const c = k.$("canvas", k.dialoog), x = c.getContext("2d"), fout = k.$(".fout", k.dialoog); x.lineWidth = 5; x.lineCap = x.lineJoin = "round"; x.strokeStyle = "#0b1f4b";
    let vorige = null, vak = [c.width, c.height, 0, 0], uit = null;
    const punt = (e) => { const r = c.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * c.width, ((e.clientY - r.top) / r.height) * c.height]; };
    const lijn = (p) => { x.beginPath(); x.moveTo(...(vorige ?? p)); x.lineTo(...p); x.stroke(); vorige = p; vak = [Math.min(vak[0], p[0]), Math.min(vak[1], p[1]), Math.max(vak[2], p[0]), Math.max(vak[3], p[1])]; };
    c.onpointerdown = (e) => { e.preventDefault(); c.setPointerCapture(e.pointerId); vorige = null; lijn(punt(e)); }; c.onpointermove = (e) => { if (vorige) for (const p of e.getCoalescedEvents?.() ?? [e]) lijn(punt(p)); }; c.onpointerup = c.onpointercancel = () => { vorige = null; };
    k.$("#leeg", k.dialoog).onclick = () => { x.clearRect(0, 0, c.width, c.height); vak = [c.width, c.height, 0, 0]; };
    k.$("#goed", k.dialoog).onclick = async (e) => {
      if (vak[2] - vak[0] < 30) { fout.textContent = "Teken eerst je handtekening"; return; }
      const r = 6, a = Math.max(0, Math.floor(vak[0] - r)), b = Math.max(0, Math.floor(vak[1] - r)), w = Math.min(c.width, Math.ceil(vak[2] + r)) - a, h = Math.min(c.height, Math.ceil(vak[3] + r)) - b, s = document.createElement("canvas"); s.width = w; s.height = h; s.getContext("2d").drawImage(c, a, b, w, h, 0, 0, w, h);
      const beeld = s.toDataURL("image/png"), oud = bewaard(k); e.target.disabled = true;
      try { await k.schrijf(oud, { soort: "stam", type: "handtekening", naam: "Handtekening", velden: {}, beeld, verhouding: w / h }); uit = beeld; k.sluitVenster(); } catch (err) { e.target.disabled = false; fout.textContent = err.message; }
    };
    k.dialoog.addEventListener("close", () => klaar(uit), { once: true });
  });
}
