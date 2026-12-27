import { keus, vink } from "/shared/deelscherm.js";

/** Hoe Papieren werkt, in een paar zinnen. */
export function hoeWerktHet({ ds }) {
  ds.venster(`<h3>Zo werkt Papieren</h3><ol class="pa-hoe"><li>Je scant een papier, of er komt een contract of polis in je mail. Je eigen server leest de tekst en zoekt van wie het is, tot wanneer het loopt en hoe je opzegt.</li>
    <li>Je kijkt het na. Bij "Waar we dit lazen" staan de zinnen erbij. Wat je verbetert, onthouden we voor die afzender.</li><li>Tik je op Klopt, dan komt het bestand in de juiste map in Bestanden. Uit je mail maken we een kopie.</li>
    <li>Moet je opzeggen of loopt iets af, dan staat het op tijd op Vandaag of in Taken. Je telefoon geeft geen melding, tenzij je dat zelf aanzet.</li></ol>
    <p class="muted">Er kijkt geen dienst van buiten mee. We zeggen niets voor je op. Lees bij twijfel het papier zelf: een voorstel kan ernaast zitten.</p>`);
}
/** Wat we lezen, waar het komt en hoe je het terugziet. */
export async function instellen(ctx) {
  const { ds, zet, melding, dlg, teken } = ctx, k = await zet("/keuzes", "GET");
  ds.venster(`<h3>Papieren</h3><fieldset class="pa-keus"><legend>Wat we lezen</legend>${vink("scans", "Alles wat ik scan", k.scans)}${vink("mail", "Contracten en polissen in mijn mail", k.mail)}
      <label data-bij="mail">Mail vanaf<input type="date" name="vanaf" required value="${k.vanaf}"></label>${vink("alles", "Ook wat al in Bestanden staat", k.alles)}</fieldset>
    <fieldset class="pa-keus"><legend>Na het nakijken</legend>${vink("opbergen", "In de map Papieren zetten", k.opbergen)}
      <div data-bij="opbergen">${keus("indeling", "Mappen", [["soort-afzender", "Per soort, dan per afzender"], ["soort", "Per soort"], ["afzender", "Per afzender"], ["jaar", "Per jaar, dan per soort"]], k.indeling)}</div>${vink("hernoem", "Het bestand een duidelijke naam geven", k.hernoem)}</fieldset>
    <fieldset class="pa-keus"><legend>Op tijd terugzien</legend><div class="pa-twee">${keus("waar", "Waar", [["vandaag", "Op Vandaag"], ["taken", "In Taken"], ["beide", "Op Vandaag en in Taken"], ["nergens", "Nergens"]], k.waar)}<label>Dagen vooraf<input type="number" name="vooraf" min="1" max="365" required inputmode="numeric" value="${k.vooraf}"></label></div></fieldset>
    <p><button type="button" class="link" data-hoe>Hoe werkt dit?</button> · <button type="button" class="link" data-over>Sla alles over wat ik nog moet nakijken</button></p>`,
  async (f) => { await zet("/keuzes", "PUT", { scans: f.scans.checked, mail: f.mail.checked, vanaf: f.vanaf.value, alles: f.alles.checked, opbergen: f.opbergen.checked, indeling: f.indeling.value, hernoem: f.hernoem.checked, waar: f.waar.value, vooraf: Number(f.vooraf.value) }); }, { daarna: teken });
  const f = dlg.firstChild.elements, bij = () => { for (const v of ["mail", "opbergen"]) dlg.querySelector(`[data-bij=${v}]`).hidden = !f[v].checked; }; bij(); dlg.firstChild.onchange = bij;
  dlg.querySelector("[data-hoe]").onclick = () => hoeWerktHet(ctx);
  dlg.querySelector("[data-over]").onclick = async () => { try { const { aantal } = await zet("/nakijken", "DELETE"); dlg.close(); melding(aantal === 1 ? "Eén papier overgeslagen. Het bestand blijft waar het is." : `${aantal} papieren overgeslagen. De bestanden blijven waar ze zijn.`); await teken(); } catch (e) { dlg.querySelector(".error").textContent = e.message; } };
}
