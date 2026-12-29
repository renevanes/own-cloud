// Houdt Google een nieuwe versie van de app tegen, dan staat op het startscherm een knop met wat je kunt doen. In je cloud staat hetzelfde onderin beeld (web/features/bijwerken.js).
import { houdtTegen, toonWeigering, weigering } from "/shared/updateweigering.js";

const telefoon = window.EigenPhone, knoppen = [...document.querySelectorAll("[data-weigering]")];
function soort() {
  try { const s = JSON.parse(telefoon.info())?.updates?.status; return s?.available ? weigering(s) : null; } catch { return null; }
}
const kijk = () => { const tegen = houdtTegen(soort()); for (const k of knoppen) k.hidden = !tegen; };
for (const k of knoppen) k.addEventListener("click", () => toonWeigering(soort(), telefoon));
window.addEventListener("eigenphone", (e) => { if (e.detail?.type === "update") kijk(); });
kijk();
