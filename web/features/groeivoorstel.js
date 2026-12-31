import { bytes } from "/shared/weergave.js";
import { icoon } from "/shared/iconen.js";
import { onderdeelLink } from "/shared/onderdeellink.js";
import { melding } from "./melding.js";
import { eur } from "./profielschuiven.js";

/**
 * Bovenaan Opslag: het voorstel om een server groter te maken voor hij vol is (src/cluster/groeivoorstel.ts). Doen laat eerst zien wat er gebeurt en
 * wat het kost; pas daarna begint er iets. Kost het meer dan je grens, dan zijn er drie keuzes: de grens hoger, zuiniger bewaren, of zo laten. Een hogere
 * grens koopt niets: daarna staat Doen er, en dat blijft een eigen tik. Koos je dat het vanzelf mag (groeikeuze.js), dan staat er wanneer het begint.
 */
const PAD = "/api/cluster/groeien", nf = (n) => Number(n).toLocaleString("nl-NL");
const moment = (ms) => new Date(ms).toLocaleString("nl-NL", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const maat = (k) => [`${nf(k.cpus)} vCPU`, `${nf(k.ram)} GB geheugen`, `${nf(Math.round(k.schijf))} GB schijf`].join(", ");

export function maakGroeivoorstel({ api, esc, teken }) {
  let v = null, gezien = false;
  const wanneer = (server) => (v.dagen < 1 ? `${server} is bijna vol.` : v.dagen < 2 ? `${server} is over ongeveer een dag vol.` : `${server} is over ongeveer ${v.dagen} dagen vol.`);
  const kost = () => (!v.keus ? "Op de plek van deze server is er geen grotere. Bij Andere mogelijkheden zie je wat wel kan." : v.extra === null ? `Een grotere server kost ongeveer ${eur(v.keus.bedrag)} per maand.`
    : v.extra > 0 ? `Een grotere schijf kost ongeveer ${eur(v.extra)} per maand extra.` : "Een grotere schijf kost niets extra.");
  const boven = () => (v.boven ? `<p>Je hele cloud kost dan ongeveer ${eur(v.boven.totaal)} per maand. Dat is meer dan je grens van ${eur(v.boven.grens)}.${v.uitgave?.stijgt ? " De aangekondigde prijsverhoging telt daarin mee." : ""}</p>` : "");
  function html() {
    if (!v) return "";
    if (v.later > Date.now()) return `<div class="note groei" data-nofold><p>Je cloud vraagt op ${new Date(v.later).toLocaleDateString("nl-NL", { day: "numeric", month: "long" })} opnieuw of er een grotere schijf mag komen.</p><div class="row wrap"><button type="button" class="ghost" data-groei="open">Nu bekijken</button></div></div>`;
    const kop = `<p><b>Je cloud heeft binnenkort meer ruimte nodig</b></p><p>${wanneer(`<a href="${onderdeelLink(v.server)}">${esc(v.naam)}</a>`)} ${kost()}</p>`, knop = (doe, naam, soort = "ghost") => `<button type="button" class="${soort}" data-groei="${doe}">${naam}</button>`;
    if (v.vooraf) return `<div class="note groei" data-nofold>${kop}<p>Je cloud begint hier vanzelf aan, na ${moment(v.vooraf.op)}.${v.uitgave?.straks ? ` Alles samen kost je cloud dan ongeveer ${eur(v.uitgave.straks)} per maand.${v.uitgave.stijgt ? " De aangekondigde prijsverhoging telt daarin mee." : ""}` : ""}</p><div class="row wrap">${knop("tegen", "Tegenhouden")}${knop("doen", "Nu al doen")}${knop("anders", "Andere mogelijkheden")}</div></div>`;
    const drie = v.keus && v.boven?.naar;
    return `<div class="note groei" data-nofold>${kop}${boven()}${v.reden ? `<p>${esc(v.reden)}</p>` : ""}
      <div class="row wrap">${drie ? `<button type="button" class="primary" data-groei="grens">Grens verhogen naar ${eur(v.boven.naar)}</button><a class="btn ghost" href="#instellingen/opslagsoorten">Zuiniger bewaren</a>` : v.keus ? `<button type="button" class="primary" data-groei="doen">Doen</button>` : ""}<button type="button" class="ghost" data-groei="later">${drie ? "Zo laten" : "Later"}</button><button type="button" class="ghost" data-groei="anders">Andere mogelijkheden</button></div></div>`;
  }
  function venster(inhoud) {
    const d = document.createElement("dialog"); d.className = "dlg files-dlg clouds-dlg"; d.innerHTML = inhoud; document.body.append(d); d.onclose = () => d.remove();
    d.querySelector("[data-dicht]").onclick = () => d.close(); d.addEventListener("click", (e) => { if (e.target.closest('a[href^="#"]')) d.close(); });
    d.showModal(); return d;
  }
  const DOE = {
    open: () => { v = { ...v, later: 0 }; teken(); },
    later: async () => { await api(`${PAD}/later`, { method: "POST", body: {} }); await haal(); melding("Je cloud vraagt het later opnieuw."); },
    tegen: async () => { await api(`${PAD}/tegen`, { method: "POST", body: {} }); await haal(); melding("Tegengehouden. Je cloud vraagt het later opnieuw."); },
    grens: () => {
      const { naar, grens } = v.boven, d = venster(`<h3>Grens verhogen</h3><p>Je grens gaat van ${eur(grens)} naar ${eur(naar)} per maand. Er wordt nu niets gekocht. Daarna staat bij het voorstel de knop Doen.</p>
        <p class="muted">Je grens geldt voor alles samen. Binnen dat bedrag mag je cloud het advies bij Profiel zelf uitvoeren, als je dat daar aanzette. Koos je bij Opslag en kosten dat een grotere server vanzelf mag, dan geldt het ook daarvoor.</p><p class="error" role="alert"></p>
        <div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Annuleren</button><button type="button" class="primary" data-ja>Verhogen</button></div>`), ja = d.querySelector("[data-ja]");
      ja.onclick = async () => {
        ja.disabled = true;
        try { await api("/api/kosten", { method: "PUT", body: { budget: naar, bevestig: true } }); await haal(); d.close(); melding(`Je grens is nu ${eur(naar)} per maand.`); } catch (e) { ja.disabled = false; d.querySelector(".error").textContent = e.message; }
      };
    },
    anders: () => {
      const rij = (icon, href, naam, uitleg) => `<li><a class="meer-row" href="${href}">${icoon(icon)}<span class="grow">${naam}<small>${uitleg}</small></span>${icoon("rechts", "chev")}</a></li>`;
      const toch = v.keus && v.boven?.naar ? `<li><button type="button" class="meer-row" data-toch>${icoon("schijf")}<span class="grow">Toch een grotere schijf<small>Je grens blijft staan. Je ziet eerst wat het kost.</small></span>${icoon("rechts", "chev")}</button></li>` : "";
      const d = venster(`<h3>Andere mogelijkheden</h3><ul class="meer-group">${toch}${rij("opslag", "#instellingen/opslagsoorten", "Grote oude bestanden verplaatsen", v.eraf ? `Er kan ongeveer ${bytes(v.eraf)} van deze server af. Dat kost niets extra.` : "Ze staan dan alleen in je opslag, niet meer op je server.")}
        ${rij("server", onderdeelLink(v.server), "Een andere grootte kiezen", "Je ziet alle groottes op deze plek met hun prijs.")}${rij("kaart", "#instellingen/profiel", "Een andere plek kiezen", "Bij Profiel zie je welke servers groot genoeg zijn.")}</ul>
        <p class="muted">Opruimen kan ook. Dat staat op dit scherm onder Opruimen.</p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Sluiten</button></div>`), k = d.querySelector("[data-toch]"); if (k) k.onclick = () => { d.close(); DOE.doen(); };
    },
    doen: () => {
      const dicht = `<div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Sluiten</button></div>`;
      if (v.hand && !v.domein) return venster(`<h3>Grotere schijf</h3><p>Je cloud heeft nog geen eigen domein. Gaat deze server weg, dan is je cloud niet te vinden. Stel eerst een domein in.</p>${dicht}`);
      const d = venster(`<h3>Grotere schijf</h3><p><b>${esc(maat(v.keus))}</b></p><p>Deze server kost ongeveer ${eur(v.keus.bedrag)} per maand.${v.nu.bedrag === null ? "" : ` Nu betaal je ${eur(v.nu.bedrag)}.`}</p>${boven()}
        <p>Je cloud maakt een nieuwe server op dezelfde plek en zet daar alles op. Pas als dat klopt en je back-up getest is, gaat de oude weg. Zolang het duurt, betaal je voor allebei.</p>
        <details class="fold"><summary>Meer hierover</summary><p>Je cloud blijft werken. Het IP-adres verandert. Dertig dagen lang kun je het terugdraaien bij Profiel, zolang alles nog op de oude maat past. Deze maat blijft daarna voor deze server staan. De rest van je cloud blijft doen wat je koos.</p></details>
        ${v.hand ? `<p class="note">Je houdt je DNS zelf bij. Je cloud zegt straks bij Profiel welk adres je moet aanpassen.</p>` : ""}<p class="error" role="alert"></p>
        <div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Annuleren</button><button type="button" class="primary" data-ja>Grotere schijf nemen</button></div>`), ja = d.querySelector("[data-ja]");
      ja.onclick = async () => {
        ja.disabled = true; const { size, schijf, bedrag } = v.keus;
        try { await api(`${PAD}/doen`, { method: "POST", body: { size, schijf, bedrag } }); d.close(); v = null; teken(); melding("Je cloud maakt de grotere server. Bij Profiel zie je hoe ver het is."); }
        // Veranderde de prijs, dan staat de nieuwe achter dit venster al klaar. Vanuit hier nog eens tikken zou de oude sturen.
        catch (e) { d.querySelector(".error").textContent = e.message; await haal(); }
      };
    },
  };
  /** Zonder voorstel, of als het nu niet te vragen is, staat er niets. */
  async function haal() { try { v = (await api(PAD)).voorstel; } catch { v = null; } teken(); }
  /** Staat er voor het eerst een voorstel dat om een keuze vraagt? */
  const nieuw = () => !gezien && !!v && !(v.later > Date.now()) && (gezien = true);
  return { html, haal, nieuw, tik: (wat) => DOE[wat]() };
}
