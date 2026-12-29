/**
 * De telefoon weigert een nieuwe versie van de app. Google laat telefoons stap voor stap alleen nog apps installeren en bijwerken van makers die zich
 * bij Google hebben aangemeld (android/signing/GOOGLE.md). De app geeft alleen door wat voor weigering het was (Weigering.java). De uitleg staat hier, want
 * dit komt uit je cloud: die werkt zichzelf wel bij, dus klopt de uitleg ook nog als de app achterloopt. Het startscherm van de app heeft een eigen
 * kopie, voor als er geen cloud is.
 */
const SOORTEN = ["maker", "controle", "internet", "later"];

/** Wat voor weigering, uit de stand van de app (Updater.status), of null. Een app van vóór deze uitleg geeft alleen de tekst van Android door. */
export function weigering(stand) {
  if (stand?.geweigerd) return SOORTEN.includes(stand.geweigerd) ? stand.geweigerd : "controle";
  const fout = String(stand?.error ?? "");
  return fout.includes("INSTALL_FAILED_VERIFICATION_FAILURE") ? "controle" : fout.includes("INSTALL_FAILED_VERIFICATION_TIMEOUT") ? "later" : null;
}
/** Heeft opnieuw proberen nu geen zin? Anders kon Google het alleen even niet nakijken. */
export const houdtTegen = (soort) => soort === "maker" || soort === "controle";

/** In één zin, met de versie als gewone tekst. */
export const weigerZin = (soort, versie) => (houdtTegen(soort) ? `Google houdt versie ${versie} van de app tegen. Alles blijft gewoon werken.`
  : soort === "internet" ? `Google kon versie ${versie} van de app niet controleren, want je telefoon had geen internet.` : `Google kon versie ${versie} van de app nu niet controleren.`);

const WAAROM = {
  maker: "Google laat je telefoon alleen nog apps bijwerken van makers die zich bij Google hebben aangemeld. Voor deze app is dat nog niet rond.",
  controle: "De controle van Google op je telefoon liet de nieuwe versie niet door. Meestal komt dat doordat de maker van de app nog niet bij Google is aangemeld.",
};

/** Het venster met wat je kunt doen. `telefoon` is de brug naar de app (window.EigenPhone). Past in de webapp en op het startscherm van de app. */
export function toonWeigering(soort, telefoon) {
  const d = document.createElement("dialog"), knop = (welk) => (typeof telefoon?.telefoonScherm === "function" ? ` <button type="button" class="link" data-scherm="${welk}">Openen</button>` : "");
  d.className = "dlg confirm"; d.id = "weigeringDlg";
  d.innerHTML = `<h2>Google houdt de update tegen</h2>
    <p>${WAAROM[soort] ?? WAAROM.controle}</p>
    <p><b>Je app en je cloud blijven gewoon werken.</b> Haal de app niet van je telefoon, want opnieuw installeren houdt Google dan ook tegen.</p>
    <p><b>Wat moet je doen?</b> Niets. De app probeert het elke dag opnieuw. Is de aanmelding rond, dan gaat het vanzelf goed.</p>
    <details class="fold"><summary>Niet wachten: zelf toestaan</summary>
      <p>Dit duurt een dag, want zo lang laat Google je wachten.</p>
      <ol><li>Open Over de telefoon en tik zeven keer op Buildnummer. Bij Samsung staat dat onder Software-informatie.${knop("toestel")}</li>
      <li>Open Opties voor ontwikkelaars en sta apps van niet-geverifieerde ontwikkelaars toe.${knop("ontwikkelaar")}</li>
      <li>Volg de stappen. Je telefoon start opnieuw op en je wacht een dag.</li>
      <li>Kom terug op hetzelfde scherm en kies voor zeven dagen of voor altijd.</li>
      <li>Tik hier op Nu proberen en daarna op Toch installeren.</li></ol>
      <p class="muted">Kies je voor altijd, dan houdt Google ook andere onbekende apps niet meer tegen. Vraagt iemand je om dit te doen, aan de telefoon of in een bericht? Doe het niet: zo werken oplichters.</p>
    </details>
    <div class="row"><span class="grow"></span>${telefoon ? '<button type="button" class="btn ghost" data-nu>Nu proberen</button>' : ""}<button type="button" class="btn primary" data-dicht>Sluiten</button></div>`;
  d.addEventListener("click", (e) => {
    const scherm = e.target.closest("[data-scherm]");
    if (scherm) return telefoon.telefoonScherm(scherm.dataset.scherm);
    if (e.target.closest("[data-nu]")) telefoon.installUpdate();
    if (e.target === d || e.target.closest("[data-nu], [data-dicht]")) d.close();
  });
  d.addEventListener("close", () => d.remove());
  document.body.append(d); d.showModal();
  return d;
}
