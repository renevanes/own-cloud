// Het slot op de Android-app (Appslot.java): bij Instellingen, Telefoon aan of uit, en hoe snel hij weer dichtgaat.
const app = window.EigenPhone ?? null;
const KEUZES = [[0, "Elke keer als je de app opent"], [1, "Na 1 minuut weg"], [5, "Na 5 minuten weg"], [15, "Na 15 minuten weg"]];

export const onderdeel = {
  maak: () => {
    document.addEventListener("change", (e) => {
      const blok = e.target.closest?.("[data-slot]")?.closest("#phoneApp"); if (!blok) return;
      app.slot(blok.querySelector("[data-slot=aan]").checked, Number(blok.querySelector("[data-slot=na]")?.value ?? e.target.dataset.na));
    });
    return {
      /** `slot` komt van de app; een oudere app kent het niet. */
      blok: (slot) => !slot ? "" : `<div class="phone-block">
      <h3>Slot op de app</h3>
      <label class="switch"><input type="checkbox" data-slot="aan" data-na="${slot.na}" ${slot.on ? "checked" : ""}><span><b>Vragen om te ontgrendelen</b><small>Met je vingerafdruk, je gezicht, of de pincode, het patroon of het wachtwoord van je telefoon.</small></span></label>
      ${slot.on && slot.kan ? `<div class="phone-sub"><label>Wanneer<select data-slot="na">${KEUZES.map(([n, tekst]) => `<option value="${n}" ${n === slot.na ? "selected" : ""}>${tekst}</option>`).join("")}</select></label></div>` : ""}
      ${slot.on && !slot.kan ? `<p class="phone-state warn">Je telefoon heeft nog geen schermvergrendeling. Stel die in bij de instellingen van je telefoon, dan werkt het slot.</p>` : ""}
    </div>`,
    };
  },
};
