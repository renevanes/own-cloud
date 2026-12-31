import { eur as bedrag } from "./profielschuiven.js";

/**
 * Bij Opslag en kosten: wat je cloud doet als een server vol raakt. Vanzelf is altijd een eigen keuze, en kan pas met een bevestigde grens. De regels
 * staan op de server (src/cluster/groeivanzelf.ts).
 */
const KOSTEN = "#instellingen/kosten", eur = (n) => bedrag(n).replace(" ", "\u00a0");
const NAAM = { vanzelf: "Vanzelf", vraag: "Eerst vragen", uit: "Niet doen" };

export function maakGroeikeuze({ api, root, klaar, hier = false }) {
  const pad = "/api/cluster/groeien/keuze"; let g = null;

  /** Waarom vanzelf nu niet te kiezen is, of waarom je cloud het toch eerst vraagt. */
  function letOp() {
    if (g.anderBetaalt) return "Vanzelf kan hier niet, want je aanbieder betaalt je servers.";
    if (!g.grens.bevestigd) return g.grens.bedrag === null ? `Vanzelf kan pas als je een grens per maand hebt. <a href="${KOSTEN}">Grens kiezen</a>` : `Vanzelf kan pas als je je grens van ${eur(g.grens.bedrag)} per maand bevestigt. <a href="${KOSTEN}">Grens bevestigen</a>`;
    return g.hand ? "Je houdt je DNS zelf bij. Daarom vraagt je cloud het altijd eerst, ook als je Vanzelf kiest." : "";
  }
  /** De keuze bij Profiel gaat over iets anders. Dat staat erbij, met hoe die nu staat. */
  const naast = () => (hier || g.profiel === null || g.profiel === undefined ? "" : `<p class="muted">Dit gaat alleen over een server die vol raakt. ${g.profiel ? "Verhuizen naar wat bij je profiel past, doet je cloud ook zelf. Dat staat bij <a href=\"#instellingen/profiel\">Profiel</a>." : "Verhuizen naar wat bij je profiel past, doet je cloud niet zelf. Dat staat bij <a href=\"#instellingen/profiel\">Profiel</a>."}</p>`);
  function blok() {
    if (!g?.enabled) return "";
    const kan = !g.anderBetaalt && g.grens.bevestigd, op = letOp();
    const keus = (naam, stand, gekozen, uitleg, dicht = false) => `<label class="check os-wijze"><input type="radio" name="${naam}" value="${stand}" ${gekozen === stand ? "checked" : ""} ${dicht ? "disabled" : ""}><span>${NAAM[stand]}${uitleg.map((u) => `<small>${u}</small>`).join("")}</span></label>`;
    const krimp = g.krimpen ?? "vraag";
    return `<h3 data-teken="server" data-state="${NAAM[g.stand]}">Grotere server</h3><form class="form os-groei"><p>Wat doet je cloud als een server binnen een maand vol is?</p>
      ${keus("groei", "vraag", g.stand, ["Je krijgt een voorstel met de prijs. Er gebeurt niets tot je op Doen tikt."])}
      ${keus("groei", "vanzelf", g.stand, [`${kan ? `Je cloud neemt zelf een grotere server, als alles samen binnen je grens van ${eur(g.grens.bedrag)} per maand blijft.` : "Je cloud neemt zelf een grotere server, binnen je grens per maand."} Je hoort het een dag van tevoren en kunt het tegenhouden. Het gebeurt hooguit één keer per 30 dagen, behalve als een server binnen 14 dagen vol is.`, "<b>Let op: dit is nog niet met echte servers geprobeerd.</b>"], !kan && g.stand !== "vanzelf")}
      ${keus("groei", "uit", g.stand, ["Je krijgt geen voorstel. Bij Gezondheid zie je nog wel als een server binnen twee weken vol is."])}
      <p>Wat doet je cloud als een server twee maanden lang half leeg is?</p>
      ${keus("krimpen", "vraag", krimp, ["Je krijgt een voorstel met wat het scheelt. Er gebeurt niets tot je op Doen tikt."])}
      ${keus("krimpen", "vanzelf", krimp, ["Je cloud neemt zelf een kleinere server, als dat minstens € 3 per maand scheelt en er daarna nog ruimte over is. Je hoort het een dag van tevoren en kunt het tegenhouden.", "<b>Let op: dit is nog niet met echte servers geprobeerd.</b>"], !kan && krimp !== "vanzelf")}
      ${keus("krimpen", "uit", krimp, ["Je krijgt geen voorstel om kleiner te worden."])}
      ${op ? `<p class="note">${op}</p>` : ""}${naast()}<p class="error" role="alert"></p><button class="primary">Opslaan</button></form>`;
  }
  root.addEventListener("submit", async (e) => {
    const f = e.target.closest(".os-groei"); if (!f) return;
    e.preventDefault(); const knop = f.querySelector(".primary"), err = f.querySelector(".error"), stand = f.elements.groei.value; err.textContent = ""; knop.disabled = true;
    try {
      const krimpen = f.elements.krimpen.value;
      await api(pad, { method: "PUT", body: { stand, krimpen } });
      await klaar(stand === "vanzelf" ? "Opgeslagen. Je hoort het een dag van tevoren als er een grotere server komt." : krimpen === "vanzelf" ? "Opgeslagen. Je hoort het een dag van tevoren als er een kleinere server komt." : stand === "vraag" ? "Opgeslagen. Je cloud vraagt het eerst." : "Opgeslagen. Je krijgt geen voorstel meer.");
    } catch (x) { err.textContent = x.message; knop.disabled = false; }
  });
  /** Een server met een oudere versie kent dit niet. Dan staat het er niet. */
  return { blok, laad: async () => { g = await api(pad).catch(() => null); } };
}
/** Zo staat een keuze hier in de lijst met wat er veranderd is. */
export const groeiRegel = (r) => (r.wat === "groeien" ? { vanzelf: "Grotere server: vanzelf", vraag: "Grotere server: eerst vragen", uit: "Grotere server: niet doen" }[r.naar] : r.wat === "krimpen" ? { vanzelf: "Kleinere server: vanzelf", vraag: "Kleinere server: eerst vragen", uit: "Kleinere server: niet doen" }[r.naar] : null);
