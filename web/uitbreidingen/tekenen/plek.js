import { icoon } from "/shared/iconen.js";
import { pdfBlad } from "/shared/pdfblad.js";

/**
 * De plek van elke handtekening aanwijzen: tik op de bladzijde, sleep hem of schuif hem met de pijltjes. Een plek heeft altijd dezelfde verhouding als de
 * handtekening die erin komt (200 bij 70, src/tekenen/pdfdraad.ts). Alles wordt meteen bewaard.
 */
const VORM = 70 / 200, BREED = [0.2, 0.28, 0.36, 0.46];
export async function plekScherm(ctx, { stuk }) {
  const { esc, vervang, probeer } = ctx, el = document.createElement("div"); el.className = "te-plek"; let s = stuk, wie = Math.max(0, s.mensen.findIndex((m) => !m.veld)), rij = Promise.resolve(), sleep = null, klok;
  el.innerHTML = `<p class="muted te-klein">Tik op de plek waar de handtekening moet komen. Zonder plek staat hij alleen op de bewijspagina.</p><div class="ds-chips te-wie" role="group" aria-label="Voor wie"></div><div class="te-blad"></div><div class="te-knoppen te-plekdoen"><button type="button" class="ghost" data-p="maat">${icoon("vergroot")}Formaat</button><button type="button" class="ghost" data-p="weg">${icoon("prullenbak")}Geen plek</button><span class="grow"></span><button type="button" class="primary" data-p="klaar">${icoon("vink")}Klaar</button></div>`;
  const $ = (q) => el.querySelector(q); let pdf = null;
  const hoog = (b, n) => (b * s.bladen[n][0] * VORM) / s.bladen[n][1], binnen = (v) => { const b = Math.min(v.b, 1), h = hoog(b, v.blad); return { blad: v.blad, b, h, x: Math.max(0, Math.min(1 - b, v.x)), y: Math.max(0, Math.min(1 - h, v.y)) }; };
  const plaats = (k, v) => { Object.assign(k.style, { left: `${v.x * 100}%`, top: `${v.y * 100}%`, width: `${v.b * 100}%`, height: `${v.h * 100}%` }); };
  /** Even wachten, zodat schuiven met de pijltjes één keer bewaart; nooit twee tegelijk. */
  function bewaar(meteen) { clearTimeout(klok); const doe = () => { const mensen = s.mensen; rij = rij.then(() => probeer(async () => { await ctx.zet(`/${s.id}`, "PUT", { mensen: mensen.map(({ id, naam, mail, ik, veld }) => ({ id, naam, mail, ik, veld })) }); })); return rij; }; if (meteen) return doe(); klok = setTimeout(doe, 500); }
  function kiezers() { $(".te-wie").innerHTML = s.mensen.map((m, i) => `<button type="button" data-wie="${i}" aria-pressed="${i === wie}">${m.veld ? icoon("vink") : ""}${esc(m.naam) || "Zonder naam"}</button>`).join(""); $(".te-wie").hidden = s.mensen.length < 2; const v = s.mensen[wie].veld; $("[data-p=weg]").disabled = !v; $("[data-p=maat]").disabled = !v; }
  function teken() {
    kiezers(); if (!pdf) return; pdf.laag.replaceChildren();
    s.mensen.forEach((m, i) => {
      if (m.veld?.blad !== pdf.n) return; const k = document.createElement("button"); k.type = "button"; k.className = "pd-plek"; k.dataset.plek = i; k.textContent = m.naam || "Handtekening"; k.setAttribute("aria-label", `Handtekening van ${m.naam || "iemand"}, schuif met de pijltjes`); k.classList.toggle("nu", i === wie); plaats(k, m.veld); pdf.laag.append(k);
    });
  }
  const zet = (i, veld, meteen) => { s = { ...s, mensen: s.mensen.map((m, n) => (n === i ? { ...m, veld } : m)) }; bewaar(meteen); };
  const punt = (e) => { const r = pdf.laag.getBoundingClientRect(); return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height]; };

  $(".te-blad").addEventListener("pointerdown", (e) => {
    const k = e.target.closest("[data-plek]"); if (!k || e.button) return; wie = Number(k.dataset.plek); const v = s.mensen[wie].veld, [x, y] = punt(e); sleep = { k, v, x, y, nu: null }; k.setPointerCapture(e.pointerId); kiezers(); for (const p of pdf.laag.children) p.classList.toggle("nu", p === k);
  });
  $(".te-blad").addEventListener("pointermove", (e) => { if (!sleep) return; const [x, y] = punt(e), v = binnen({ ...sleep.v, x: sleep.v.x + x - sleep.x, y: sleep.v.y + y - sleep.y }); if (!sleep.nu && Math.hypot(x - sleep.x, y - sleep.y) < 0.01) return; sleep.nu = v; plaats(sleep.k, v); });
  for (const soort of ["pointerup", "pointercancel"]) $(".te-blad").addEventListener(soort, () => { const d = sleep; sleep = null; if (d?.nu) { zet(wie, d.nu); teken(); } });
  $(".te-blad").addEventListener("click", (e) => {
    if (!e.target.closest(".pd-blad") || e.target.closest("[data-plek]")) return; const [x, y] = punt(e), b = s.mensen[wie].veld?.b ?? BREED[1], h = hoog(b, pdf.n); zet(wie, binnen({ blad: pdf.n, b, x: x - b / 2, y: y - h / 2 }));
    // Klaar met deze, dan vanzelf door naar wie nog geen plek heeft.
    teken(); const volgende = s.mensen.findIndex((m) => !m.veld); if (volgende >= 0) { wie = volgende; teken(); }
  });
  el.addEventListener("keydown", (e) => {
    const k = e.target.closest("[data-plek]"), d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!k || !d) return; e.preventDefault(); wie = Number(k.dataset.plek); const v = s.mensen[wie].veld, st = e.shiftKey ? 0.05 : 0.01; const n = binnen({ ...v, x: v.x + d[0] * st, y: v.y + d[1] * st }); zet(wie, n); plaats(k, n); kiezers();
  });
  el.addEventListener("click", (e) => {
    const w = e.target.closest("[data-wie]"), p = e.target.closest("[data-p]")?.dataset.p; if (w) { wie = Number(w.dataset.wie); const v = s.mensen[wie].veld; if (v && v.blad !== pdf.n) pdf.naar(v.blad); return teken(); }
    if (p === "weg") { zet(wie, null); teken(); } // Elke tik een maat groter, en na de grootste weer klein.
    else if (p === "maat") { const v = s.mensen[wie].veld, n = BREED.find((x) => x > v.b + 0.001) ?? BREED[0]; zet(wie, binnen({ ...v, b: n, x: v.x + (v.b - n) / 2 })); teken(); }
    else if (p === "klaar") void bewaar(true).then(() => (history.length > 1 ? history.back() : vervang(s.id)));
  });
  kiezers();
  return { el, klaar() { pdf = pdfBlad($(".te-blad"), { url: `/api/bestanden/${s.bestand.id}/inhoud/stuk.pdf`, maten: s.bladen, blad: s.mensen[wie].veld?.blad ?? s.bladen.length - 1, opBlad: () => { if (pdf) teken(); } }); teken(); }, dicht() { clearTimeout(klok); pdf?.dicht(); } };
}
