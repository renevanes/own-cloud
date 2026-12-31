import { onderdeelLink } from "/shared/onderdeellink.js";
import { melding } from "./melding.js";
import { eur } from "./profielschuiven.js";

/** Bovenaan Opslag: het voorstel om een server kleiner te maken als er lang ruimte is. Groter worden gaat voor. */
const PAD = "/api/cluster/krimpen", nf = (n) => Number(n).toLocaleString("nl-NL");
const moment = (ms) => new Date(ms).toLocaleString("nl-NL", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
const maat = (k) => [`${nf(k.cpus)} vCPU`, `${nf(k.ram)} GB geheugen`, `${nf(Math.round(k.schijf))} GB schijf`].join(", ");

export function maakKrimpvoorstel({ api, esc, teken }) {
  let v = null;
  function html() {
    if (!v) return "";
    if (v.later > Date.now()) return `<div class="note groei" data-nofold><p>Je cloud vraagt op ${new Date(v.later).toLocaleDateString("nl-NL", { day: "numeric", month: "long" })} opnieuw of een kleinere server mag.</p></div>`;
    const kop = `<p><b>Een server kan kleiner</b></p><p>Al ${v.dagen} dagen is minder dan de helft van <a href="${onderdeelLink(v.server)}">${esc(v.naam)}</a> in gebruik. ${v.scheelt === null ? "" : `Dat scheelt ongeveer ${eur(v.scheelt)} per maand.`}</p>`;
    const knop = (doe, naam, soort = "ghost") => `<button type="button" class="${soort}" data-krimp="${doe}">${naam}</button>`;
    if (v.vooraf) return `<div class="note groei" data-nofold>${kop}<p>Je cloud begint hier vanzelf aan, na ${moment(v.vooraf.op)}.${v.uitgave?.straks ? ` Alles samen kost je cloud dan ongeveer ${eur(v.uitgave.straks)} per maand.` : ""}</p><div class="row wrap">${knop("tegen", "Tegenhouden")}${knop("doen", "Nu al doen")}</div></div>`;
    return `<div class="note groei" data-nofold>${kop}${v.reden ? `<p>${esc(v.reden)}</p>` : ""}<div class="row wrap">${v.keus ? knop("doen", "Doen", "primary") : ""}${knop("later", "Later")}</div></div>`;
  }
  const DOE = {
    later: async () => { await api(`${PAD}/later`, { method: "POST", body: {} }); await haal(); melding("Je cloud vraagt het later opnieuw."); },
    tegen: async () => { await api(`${PAD}/tegen`, { method: "POST", body: {} }); await haal(); melding("Tegengehouden. Je cloud vraagt het later opnieuw."); },
    doen: async () => {
      if (!v?.keus || !confirm(`Een kleinere server: ${maat(v.keus)}. Je cloud maakt eerst een nieuwe server ernaast. Doorgaan?`)) return;
      try { await api(`${PAD}/doen`, { method: "POST", body: { size: v.keus.size, schijf: v.keus.schijf, bedrag: v.keus.bedrag } }); v = null; teken(); melding("Je cloud maakt de kleinere server. Bij Profiel zie je hoe ver het is."); }
      catch (e) { melding(e.message); await haal(); }
    },
  };
  async function haal() { try { v = (await api(PAD)).voorstel; } catch { v = null; } teken(); }
  return { html, haal, tik: (wat) => DOE[wat]() };
}
