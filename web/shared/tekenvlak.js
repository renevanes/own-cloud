/**
 * Een vlak waarin je met je vinger, pen of muis je handtekening zet. Het onthoudt alleen de lijnen, in hele getallen waarbij het vlak MAAT breed is: zo
 * komt er nooit een plaatje van een ander binnen (src/tekenen/lijnen.ts leest ze na) en blijft de handtekening scherp op elk formaat.
 */
export const MAAT = 2000;
const DICHT = 7, MAX = 5900;
export function tekenvlak(vak, { anders } = {}) {
  vak.classList.add("tekenvlak");
  vak.innerHTML = `<canvas role="img" aria-label="Vlak om je handtekening in te tekenen"></canvas><span aria-hidden="true">Teken hier je handtekening</span><button type="button" hidden>Opnieuw</button>`;
  const c = vak.querySelector("canvas"), hint = vak.querySelector("span"), knop = vak.querySelector("button"), g = c.getContext("2d"); let lijnen = [], bezig = null, punten = 0;
  const maat = () => { const S = Math.min(devicePixelRatio || 1, 3); c.width = Math.round(c.clientWidth * S); c.height = Math.round(c.clientHeight * S); teken(); };
  function streep(l) {
    const k = c.width / MAAT, x = (i) => l[i * 2] * k, y = (i) => l[i * 2 + 1] * k, n = l.length / 2; g.beginPath();
    if (n === 1) { g.arc(x(0), y(0), g.lineWidth * 0.7, 0, 7); return g.fill(); }
    g.moveTo(x(0), y(0)); for (let i = 1; i < n - 1; i++) g.quadraticCurveTo(x(i), y(i), (x(i) + x(i + 1)) / 2, (y(i) + y(i + 1)) / 2); g.lineTo(x(n - 1), y(n - 1)); g.stroke();
  }
  function teken() { g.clearRect(0, 0, c.width, c.height); g.lineCap = g.lineJoin = "round"; g.lineWidth = c.width / 150; g.strokeStyle = g.fillStyle = getComputedStyle(c).color; for (const l of lijnen) streep(l); }
  const stand = () => { hint.hidden = lijnen.length > 0; knop.hidden = !lijnen.length; anders?.(lijnen.length > 0); };
  const plek = (e) => { const r = c.getBoundingClientRect(), k = MAAT / r.width, tel = (n) => Math.max(0, Math.min(MAAT, Math.round(n * k))); return [tel(e.clientX - r.left), tel(e.clientY - r.top)]; };
  function erbij(p, altijd) { const n = bezig.length; if (punten >= MAX || (!altijd && Math.hypot(p[0] - bezig[n - 2], p[1] - bezig[n - 1]) < DICHT)) return; bezig.push(...p); punten++; }
  c.addEventListener("pointerdown", (e) => { if (bezig || e.button) return; e.preventDefault(); c.setPointerCapture(e.pointerId); bezig = []; erbij(plek(e), true); if (!bezig.length) { bezig = null; return; } lijnen.push(bezig); teken(); stand(); });
  c.addEventListener("pointermove", (e) => { if (!bezig) return; for (const ev of e.getCoalescedEvents?.() ?? [e]) erbij(plek(ev)); teken(); });
  for (const s of ["pointerup", "pointercancel"]) c.addEventListener(s, () => { bezig = null; });
  knop.onclick = () => { lijnen = []; punten = 0; teken(); stand(); };
  new ResizeObserver(maat).observe(c); stand();
  return { lijnen: () => lijnen, leeg: () => !lijnen.length };
}
