/**
 * Bij Kosten: "Wat er meetelt", een regel voor alles waar je bij een aanbieder voor kunt betalen, ook als het nu niets kost. Zo zie je dat er
 * niets is vergeten. Met een venster voor het netwerkverkeer en een voor de btw.
 */
import { onderdeelLink } from "/shared/onderdeellink.js";
import { bytes } from "/shared/weergave.js";

const dag = (ts) => new Date(ts).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
/** Opgeteld wat bekend is; null als er ergens iets onbekend is en de rest niets kost. */
const som = (l) => { const b = l.filter((x) => typeof x === "number"); return b.length || !l.length ? b.reduce((a, x) => a + x, 0) : null; };

/** Een schijf, kopie of adres dat is achtergebleven. */
function losTekst(l) {
  if (!l) return "Je cloud keek nog niet wat er in je account staat.";
  if (!l.aantal) return "Er is niets achtergebleven.";
  const wat = l.aantal === 1 ? "1 schijf, kopie, adres of server is achtergebleven." : `${l.aantal} schijven, kopieën, adressen of servers zijn achtergebleven.`;
  return !l.onbekend ? wat : l.onbekend === l.aantal ? `${wat} Wat dat kost weten we niet.` : `${wat} Van een deel weten we de prijs niet.`;
}

export function meetelt(k, { regel, eur }) {
  const d = k.delen, van = (naam) => som(k.aanbieders.map((a) => a[naam]).filter((x) => x !== undefined)), bedrag = (n) => (n === null ? "Onbekend" : eur(n)), knop = (id, tekst, naam) => `<button type="button" class="ghost" data-delen="${id}" aria-label="${naam}">${tekst}</button>`;
  const oud = d.oud.bedrag * (1 + (k.btw ?? 0) / 100), opslag = van("opslag"), uit = d.verkeer.reduce((a, v) => a + v.uit, 0), hele = d.verkeer.reduce((a, v) => a + v.hele, 0), ruimte = k.aanbieders.reduce((a, x) => a + (x.bytes ?? 0), 0);
  return `<ul class="feature-list">${[
    regel("Servers", k.slaapt ? "Je cloud slaapt, dus er draait er geen" : d.schijfOnbekend ? (d.servers === 1 ? "1 server, met zijn vaste adres. Van de schijf is de grootte niet bekend." : `${d.servers} servers, met hun vaste adres. Van een schijf is de grootte niet bekend.`) : d.servers === 1 ? "1 server, met zijn vaste adres en schijf" : `${d.servers} servers, met hun vaste adres en schijf`, bedrag(van("servers"))),
    regel("Opslag", d.opslagen === 1 ? `${bytes(ruimte)} op 1 plek` : `${bytes(ruimte)} op ${d.opslagen} plekken`, bedrag(opslag === null ? null : Math.max(0, opslag - oud))),
    regel("Oude versies in je back-ups", d.oud.onbekend ? "Op een van de plekken mag je cloud dit niet zien" : d.oud.bytes ? `${bytes(d.oud.bytes)} van bestanden die zijn gewijzigd of gewist` : "Er staan er nu geen", d.oud.onbekend && !d.oud.bytes ? "Onbekend" : eur(oud)),
    regel("Verkeer naar buiten", !d.verkeer.length ? "Je cloud begint net met meten" : d.verkeer.some((v) => v.kort) ? `${bytes(uit)} tot nu toe. Over een week is bekend wat een hele maand kost.` : `Ongeveer ${bytes(hele)} per maand, ook tussen je clouds`, bedrag(van("verkeer")), d.verkeer.length ? knop("verkeer", "Bekijk", "Verkeer bekijken") : ""),
    regel("Verkeer naar binnen", "Daar rekenen je aanbieders niets voor", "Gratis"),
    regel("Tijdelijke servers", "Eenmalig, bij een update, de oefening of een verhuizing. Dit zijn de afgelopen 30 dagen.", eur(van("tijdelijk") ?? 0)),
    d.ophalen === null ? "" : regel("Uit het archief halen", `Alleen als je dat doet: ${eur(d.ophalen * 100)} per 100 GB`, eur(0)),
    regel("Wat je cloud niet meer gebruikt", losTekst(d.los), d.los ? bedrag(d.los.aantal && d.los.onbekend === d.los.aantal ? null : van("los") ?? 0) : "Onbekend", d.los?.aantal ? `<a class="btn ghost" href="${onderdeelLink("kwijt")}" aria-label="Bekijken wat je cloud niet meer gebruikt">Bekijk</a>` : ""),
    regel("Domeinnaam en de rest", "Vul je zelf in bij Vaste kosten", eur(k.vast)),
    regel("Btw", k.btw ? `${String(k.btw).replace(".", ",")}% zit bij de bedragen van je aanbieders` : `Zit er niet bij. Met 21% wordt het samen ${eur((k.bedrag - k.vast) * 1.21 + k.vast)}.`, "", knop("btw", "Wijzig", "Btw wijzigen")),
  ].join("")}</ul>`;
}

function venster(inhoud) {
  const dialog = document.createElement("dialog"); dialog.className = "dlg files-dlg"; document.body.append(dialog); dialog.onclose = () => dialog.remove();
  dialog.innerHTML = inhoud; dialog.querySelector("[data-dicht]").onclick = () => dialog.close(); dialog.showModal();
  return dialog;
}

/** Wat verkeer hier kost, in één zin. */
function regels(p, eur) {
  if (!p || p.gb === null) return p?.vrij ? `De eerste ${p.vrij} GB per maand is gratis. Wat het daarna kost, geeft de aanbieder niet in euro's.` : "We weten niet wat deze aanbieder hiervoor rekent.";
  if (p.gb === 0) return p.langzamer ? "Gratis. Is het heel veel, dan wordt de server langzamer." : "Gratis";
  const per = eur(p.gb * 100), vrij = Math.round(p.vrij ?? 0).toLocaleString("nl-NL");
  return !p.vrij ? `${per} per 100 GB` : p.per === "server" ? `De eerste ${vrij} GB per maand is gratis, daarna ${per} per 100 GB` : `De eerste ${vrij} GB per maand is gratis voor al je opslag daar samen, daarna ${per} per 100 GB`;
}

export function verkeerVenster(k, { regel, eur, esc }) {
  const l = k.delen.verkeer, bron = (v) => (v.prijs ? `<a href="${esc(v.prijs.bron)}" target="_blank" rel="noopener">Nagekeken op ${dag(v.prijs.op)}</a>` : "");
  const server = (v) => `Naar je andere servers ${bytes(v.naar_servers)}, naar je opslag ${bytes(v.naar_opslag)}, de rest naar buiten je cloud. Binnen kwam ${bytes(v.binnen)}.`;
  const opslag = (v) => (v.gratis ? `Opgehaald door je servers. Nog ${bytes(v.gratis)} was gratis, naar een server op dezelfde plek. Erin ging ${bytes(v.binnen)}.` : `Opgehaald door je servers. Erin ging ${bytes(v.binnen)}.`);
  const lijst = (soort, tekst) => l.filter((v) => v.soort === soort).map((v) => regel(esc(v.naam), [tekst(v), regels(v.prijs, eur), bron(v)].filter(Boolean).join("<br>"), bytes(v.uit))).join("");
  const opslagen = lijst("opslag", opslag);
  venster(`<h3>Netwerkverkeer</h3><p class="muted">Een aanbieder rekent alleen wat naar buiten gaat. Tussen twee clouds betaal je dus één keer, bij de cloud die verstuurt.</p>
    <h4>Uit je servers</h4><ul class="feature-list">${lijst("server", server)}</ul>${opslagen ? `<h4>Uit je opslag</h4><ul class="feature-list">${opslagen}</ul>` : ""}
    <p class="muted">Rechts staat deze maand tot nu toe, geteld sinds ${dag(Math.min(...l.map((v) => v.sinds)))}.</p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Sluiten</button></div>`);
}

export function btwVenster(k, save) {
  const dialog = venster(`<form><h3>Btw</h3><p class="muted">Aanbieders noemen hun prijzen zonder btw. Betaal je die wel, vul dan het percentage in. Alle bedragen van aanbieders en je grens rekenen daar dan mee. Vaste kosten blijven zoals je ze invulde.</p>
    <label>Btw in procenten<input name="btw" inputmode="decimal" autocomplete="off" placeholder="Bijvoorbeeld 21" value="${k.btw == null ? "" : String(k.btw).replace(".", ",")}"><small>Leeg is zonder btw.</small></label><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-dicht>Annuleren</button><button class="primary">Opslaan</button></div></form>`);
  dialog.querySelector("form").onsubmit = async (e) => {
    e.preventDefault();
    const v = e.target.elements.btw.value.trim().replace(/\s*%$/, ""), n = v ? Number(v.replace(",", ".")) : null;
    try {
      if (n !== null && !(n >= 0 && n <= 30)) throw new Error("Vul een percentage in tussen 0 en 30, bijvoorbeeld 21");
      await save({ btw: n }, n ? "Btw telt nu mee." : "Btw telt niet mee."); dialog.close();
    } catch (err) { dialog.querySelector(".error").textContent = err.message; }
  };
}
