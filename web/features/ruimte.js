import { phoneScreen } from "./fold.js";

/**
 * Op de telefoon krijgt wat je opent zoveel mogelijk van het scherm. De opmaak staat in shared/ruimte.css; hier alleen
 * wat een tik nodig heeft.
 */

/** Je opent iets om het te bekijken: niet meteen het toetsenbord eroverheen. Aanroepen na showModal(). */
export function zonderToetsenbord(dlg) {
  const kop = dlg.querySelector("h3");
  if (!phoneScreen() || !kop) return;
  kop.tabIndex = -1; kop.focus();
}

/** De foto: gegevens achter een knop, en een tik op de foto haalt de knoppen weg of terug. */
function createRuimte() {
  const dlg = document.querySelector("#photoDlg"), knop = dlg.querySelector("#pvGegevens");
  knop.onclick = () => knop.setAttribute("aria-expanded", String(dlg.classList.toggle("met-gegevens")));
  dlg.querySelector("#pvMedia").addEventListener("click", (e) => { if (phoneScreen() && !e.target.closest("video")) dlg.classList.toggle("kaal"); });
  dlg.addEventListener("close", () => dlg.classList.remove("kaal"));
  return {};
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createRuimte };
