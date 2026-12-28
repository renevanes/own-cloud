import { keus, vink } from "/shared/deelscherm.js";
import { icoon } from "/shared/iconen.js";
import { dagNaam, klok, minuten, plus } from "./blad.js";

const DAGEN = ["", "Elke maandag", "Elke dinsdag", "Elke woensdag", "Elke donderdag", "Elke vrijdag", "Elke zaterdag", "Elke zondag"];
export function hoeWerktHet({ ds, st }) {
  const plant = !!st.basis?.maak.length;
  ds.venster(`<h3>Zo werkt het rooster</h3><ol class="ro-hoe"><li>${plant ? "Zet bij Plannen wie wanneer werkt. Een week die lijkt op een eerdere neem je in één keer over." : "Wie je groep beheert maakt het rooster, en anders de eigenaar van de cloud."}</li>
    <li>${plant ? "Je ziet het meteen als iemand verlof heeft, niet kan, of te weinig rust krijgt. We houden niets tegen: jij beslist." : "Zet erbij wanneer je niet kunt. Wie plant ziet dat, en ziet ook je verlof."}</li>
    <li>${plant ? "Het team ziet niets tot je op Delen tikt. Dan krijgt iedereen één bericht." : "Je diensten staan hier en in je agenda. Verandert er iets, dan krijg je bericht."}</li><li>Kan iemand niet, dan vraagt die hier of een ander de dienst overneemt.</li></ol>
    <p class="muted">Verlof vraag je aan bij Team. De grenzen komen uit de Arbeidstijdenwet voor volwassenen; in je cao kan iets anders staan. We rekenen geen loon uit.</p>`);
}
/** Het tandwiel: je agenda, en voor de eigenaar wat er voor iedereen geldt. */
export function instellen(ctx) {
  const { ds, zet, dlg, st, teken } = ctx, b = st.basis, form = ds.venster(`<h3>Rooster</h3>${vink("agenda", "Mijn diensten in mijn agenda zetten", b.agenda || !b.mijn.length)}
    ${b.eigenaar ? `<fieldset class="ro-keus"><legend>Voor iedereen</legend>${keus("ruilen", "Een dienst door een ander laten overnemen", [["akkoord", "Mag, als wie plant het goedvindt"], ["vrij", "Mag altijd, zonder te vragen"], ["uit", "Mag niet"]], b.regels.ruilen)}${keus("zien", "Wat ziet een medewerker", [["team", "Het rooster van het hele team"], ["eigen", "Alleen de eigen diensten"]], b.regels.zien)}</fieldset>` : ""}
    <div class="ro-knoppen"><button type="button" class="ghost" data-niet>${icoon("klok")}Wanneer kan ik niet?</button><button type="button" class="ghost" data-uren>${icoon("overzicht")}Uren per maand</button></div><p><button type="button" class="link" data-hoe>Hoe werkt dit?</button></p>`, async (f) => {
    if (f.agenda.checked !== (b.agenda || !b.mijn.length)) await zet("/agenda", "PUT", { aan: f.agenda.checked }); if (b.eigenaar) await zet("/regels", "PUT", { ruilen: f.ruilen.value, zien: f.zien.value });
  }, { daarna: teken });
  form.querySelector("[data-hoe]").onclick = () => hoeWerktHet(ctx); form.querySelector("[data-niet]").onclick = () => nietVenster(ctx); form.querySelector("[data-uren]").onclick = () => { dlg.close(); ctx.ga("uren"); };
}
/** Wanneer je niet kunt: elke week, of op één dag. */
export function nietVenster(ctx) {
  const { ds, zet, st, dlg, teken } = ctx; let blad = 0;
  const rij = (n) => `<li><span class="grow">${n.dag ? dagNaam(n.dag, { weekday: "long", day: "numeric", month: "long" }) : DAGEN[n.weekdag]}<small>${n.begin === 0 && n.eind === 1440 ? "De hele dag" : `${klok(n.begin)} tot ${n.eind === 1440 ? "24:00" : klok(n.eind)}`}</small></span><button type="button" class="ghost icoonknop" data-weg="${n.id}" aria-label="Weghalen">${icoon("prullenbak")}</button></li>`;
  const lijst = (l) => (l.length ? `<ul class="ro-vragen">${l.slice(blad * 4, blad * 4 + 4).map(rij).join("")}</ul>${l.length > 4 ? `<button type="button" class="ghost" data-meer>${icoon("rechts")}${`${blad * 4 + 1} tot ${Math.min(l.length, blad * 4 + 4)} van ${l.length}`}</button>` : ""}` : "");
  const form = ds.venster(`<h3>Wanneer kun je niet?</h3><p class="muted">Wie het rooster maakt ziet dit. Een reden hoeft niet. Voor vakantie vraag je verlof aan bij Team.</p><div data-lijst>${lijst(st.basis.niet)}</div>
    <div class="ro-twee">${keus("welk", "Dag", [...DAGEN.slice(1).map((n, i) => [i + 1, n]), ["dag", "Op één dag"]], 1)}<label data-dag hidden>Datum<input type="date" name="dag" min="${st.basis.vandaag}" value="${plus(st.basis.vandaag, 7)}"></label></div>
    ${vink("heel", "De hele dag", true)}<div class="ro-twee" data-tijd hidden><label>Van<input type="time" name="van" value="09:00"></label><label>Tot<input type="time" name="tot" value="13:00"></label></div>`, async (f) => {
    const een = f.welk.value === "dag", t = f.heel.checked ? {} : { begin: minuten(f.van.value), eind: minuten(f.tot.value) || 1440 };
    st.basis.niet = (await zet("/niet", "POST", { ...(een ? { dag: f.dag.value } : { weekdag: Number(f.welk.value) }), ...t })).niet; blad = 0; form.querySelector("[data-lijst]").innerHTML = lijst(st.basis.niet); form.querySelector(".error").textContent = ""; return false;
  }, { knop: "Toevoegen" });
  form.querySelector("[data-close]").textContent = "Klaar"; // wat je toevoegt staat er meteen
  form.onchange = () => { form.querySelector("[data-dag]").hidden = form.elements.welk.value !== "dag"; form.querySelector("[data-tijd]").hidden = form.elements.heel.checked; };
  form.onclick = async (e) => { const b = e.target.closest("[data-weg],[data-meer]"); if (!b) return; if (b.dataset.weg) st.basis.niet = (await zet(`/niet/${b.dataset.weg}`, "DELETE")).niet; else blad++; if (blad * 4 >= st.basis.niet.length) blad = 0; form.querySelector("[data-lijst]").innerHTML = lijst(st.basis.niet); };
  dlg.addEventListener("close", () => teken(), { once: true });
}
