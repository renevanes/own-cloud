import { icoon } from "/shared/iconen.js";

/**
 * Vegen over een heel vlak, zoals een foto of de maand in de agenda: `doe` = { links, rechts, omlaag }, elk een functie of niets.
 * Regels in een lijst opzij vegen staat in vegen.js. Vanaf de rand van het scherm is een veeg altijd van de telefoon zelf (terug).
 */
export function veegVlak(vlak, doe) {
  let van = null;
  vlak.addEventListener("touchstart", (e) => { van = e.touches.length === 1 && !vlak.dataset.vergroot && (window.visualViewport?.scale ?? 1) < 1.05 ? e.touches[0] : null; }, { passive: true });
  vlak.addEventListener("touchcancel", () => { van = null; });
  vlak.addEventListener("touchend", (e) => {
    if (!van || vlak.dataset.vergroot) return; // vergroot: dan schuift de foto zelf
    const dx = e.changedTouches[0].clientX - van.clientX, dy = e.changedTouches[0].clientY - van.clientY; van = null;
    if (Math.abs(dx) > 60 && Math.abs(dx) > 1.5 * Math.abs(dy)) (dx < 0 ? doe.links : doe.rechts)?.();
    else if (dy > 90 && dy > 1.5 * Math.abs(dx)) doe.omlaag?.();
  });
}

const GENOEG = 70;
/** Bovenaan een lijst omlaag trekken ververst, net als de knop (verversen.js). Alleen waar die knop ook is. */
function createGebaren() {
  const app = document.querySelector("#app"), knop = document.querySelector(".bovenbalk [data-ververs]"), teken = document.createElement("div");
  teken.id = "trekVerversen"; teken.setAttribute("aria-hidden", "true"); teken.innerHTML = icoon("ververs"); app.append(teken);
  let t = null;
  const bovenaan = (el) => { for (; el && el !== app; el = el.parentElement) if (el.scrollTop > 0) return false; return true; };
  const los = () => { t = null; teken.classList.remove("trekt", "klaar"); teken.style.transform = ""; };

  app.addEventListener("touchstart", (e) => {
    los();
    if (e.touches.length !== 1 || knop.classList.contains("weg") || !e.target.closest(".tab") || e.target.closest("textarea, input, select, video, .kaart-vlak") || !bovenaan(e.target)) return;
    t = { x: e.touches[0].clientX, y: e.touches[0].clientY, ver: 0 };
  }, { passive: true });
  app.addEventListener("touchmove", (e) => {
    if (!t) return;
    const dx = e.touches[0].clientX - t.x, dy = e.touches[0].clientY - t.y;
    if (e.touches.length > 1 || (!t.bezig && (dy < -8 || Math.abs(dx) > 12 && Math.abs(dx) > dy))) return los(); // omhoog, opzij of met twee vingers
    if (!t.bezig && dy < 12) return;
    t.bezig = true; t.ver = Math.max(0, Math.min(110, dy * 0.5));
    teken.classList.add("trekt"); teken.classList.toggle("klaar", t.ver >= GENOEG);
    teken.style.transform = `translate(-50%, ${t.ver}px) rotate(${t.ver * 3}deg)`;
  }, { passive: true });
  app.addEventListener("touchend", () => { const ver = t?.ver ?? 0; los(); if (ver >= GENOEG) knop.click(); });
  app.addEventListener("touchcancel", los);
  return {};
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createGebaren };
