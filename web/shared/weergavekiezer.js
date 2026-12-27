import { icoon } from "./iconen.js";

/**
 * Een knop die noemt welke weergave je ziet, en bij een tik een venster met alle andere. Voor wat je vaak wisselt; vaste keuzes horen op
 * een scherm als Hoe Agenda werkt (gedrag.js). `weergaven` = { id: { naam, uitleg, icoon } }; `meer` = { href, tekst } van dat scherm.
 * `toon(nu)` zet de naam op de knop; `kies(nu, klaar)` opent het venster en roept `klaar(id)` aan. Opmaak: weergavekiezer.css.
 */
export function maakWeergavekiezer({ knop, id, weergaven, meer = null }) {
  const dialog = document.createElement("dialog"); dialog.className = "dlg weergave-dlg"; dialog.id = id; document.body.append(dialog); let gekozen = null;
  knop.classList.add("weergave-knop"); knop.setAttribute("aria-haspopup", "dialog");
  dialog.addEventListener("click", (e) => {
    if (e.target === dialog || e.target.closest("[data-dicht], a")) return dialog.close();
    const b = e.target.closest("[data-weergave]"); if (b) { dialog.close(); gekozen?.(b.dataset.weergave); }
  });
  return {
    toon(nu) {
      const { naam } = weergaven[nu]; knop.innerHTML = `${icoon("weergave")}<span></span>${icoon("rechts", "neer")}`; knop.children[1].textContent = naam; knop.setAttribute("aria-label", `Weergave: ${naam}`);
    },
    kies(nu, klaar) {
      gekozen = klaar;
      dialog.innerHTML = `<h3>Weergave</h3><ul class="files-acts">${Object.entries(weergaven).map(([w, { naam, uitleg, icoon: teken }]) => `<li><button type="button" class="meer-row" data-weergave="${w}" ${w === nu ? 'aria-current="true"' : ""}>${icoon(teken)}<span class="grow">${naam}<small>${uitleg}</small></span>${w === nu ? icoon("vink", "nu") : ""}</button></li>`).join("")}</ul>
        <div class="row">${meer ? `<a class="btn ghost" href="${meer.href}">${icoon("instellingen")}${meer.tekst}</a>` : ""}<span class="grow"></span><button type="button" class="ghost" data-dicht>Sluiten</button></div>`;
      dialog.showModal();
    },
  };
}
