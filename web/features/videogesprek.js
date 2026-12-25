import { icoon } from "/shared/iconen.js";

/**
 * Een videogesprek bij een afspraak: haalt een link bij de dienst die je koppelde (src/koppelingen, soort videobellen) en zet die bij
 * Locatie, zodat gasten hem in de uitnodiging zien. Staat er al een link, dan doe je hier meteen mee.
 */
const LINK = /https:\/\/[^\s<>"']+/;

function maak({ api, esc }) {
  const f = document.querySelector("#eventForm").elements, balk = document.createElement("div"); balk.className = "video-balk"; balk.id = "videoBalk"; f.location.after(balk);
  let vast = false, stond = "";
  function teken(uitleg = "") {
    const link = LINK.exec(f.location.value)?.[0] ?? LINK.exec(f.description.value)?.[0]; balk.hidden = vast && !link;
    // Niet onder je vinger opnieuw tekenen: tik je na het typen meteen op de knop, dan moet die er nog staan.
    if (stond === `${link}|${uitleg}`) return; stond = `${link}|${uitleg}`;
    balk.innerHTML = `${link ? `<a class="btn ghost" href="${esc(link)}" target="_blank" rel="noopener noreferrer">${icoon("camera")}Meedoen</a>` : `<button type="button" class="ghost" data-maak>${icoon("camera")}Videogesprek</button>`}${uitleg ? `<p class="muted" role="status">${uitleg}</p>` : ""}`;
  }
  balk.addEventListener("click", async (e) => {
    const knop = e.target.closest("[data-maak]"); if (!knop) return; knop.disabled = true;
    try {
      const { link } = await api("/api/koppelingen/vergaderlink", { method: "POST", body: {} });
      // Staat er al een adres, dan blijft dat staan en komt de link bij de omschrijving.
      if (f.location.value.trim()) f.description.value = [f.description.value.trim(), link].filter(Boolean).join("\n"); else f.location.value = link;
      teken();
    } catch (err) { knop.disabled = false; teken(err.status === 404 ? 'Kies eerst met welke dienst je belt, bij <a href="#instellingen/koppelingen">Koppelingen</a>.' : esc(err.message)); }
  });
  for (const v of [f.location, f.description]) v.addEventListener("change", () => teken());
  balk.addEventListener("click", (e) => { if (e.target.closest('a[href^="#"]')) document.querySelector("#eventDlg").close(); });
  return { vul(alleenLezen) { vast = alleenLezen; stond = ""; teken(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
