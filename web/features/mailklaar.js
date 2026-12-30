/**
 * Klaar voor mail naar buiten (Mijn cloud, Domein en mail): kijkt vooraf of mail goed aankomt, en laat andere mailservers alleen over een veilige
 * verbinding bij je bezorgen (src/mailklaar). Mail gaat hier nooit open. Dat doet de eigenaar zelf, bij Mailadres en verzenden.
 */
import { SOEV_CSS, venster } from "/shared/soevereiniteit.js";
import { foldSections } from "./fold.js";

const STAND = { goed: ["Goed", "goed"], klaar: ["Ligt klaar", "goed"], letop: ["Let op", "matig"], mis: ["Nog doen", "slecht"], stil: ["Geen antwoord", ""] };
const REGEL = { mx: "Mail ontvangen", spf: "Versturen mag vanaf jouw cloud", dkim: "Handtekening onder je mail", dmarc: "Beleid tegen vervalsing", sts: "Mail alleen over een veilige verbinding", "sts-web": "Waar het beleid daarvoor staat", tlsrpt: "Verslagen van andere mailservers" };
const NU = { goed: "staat goed", leeg: "staat er nog niet", anders: "er staat iets anders", stil: "geen antwoord" };
const KIES = {
  weg: ["Uit", "Andere mailservers versleutelen als het kan, en bezorgen anders open."],
  proef: ["Op proef", "Ze melden wat er misgaat, en bezorgen altijd. Begin hiermee, en laat het twee weken zo staan nadat je mail opent."],
  streng: ["Streng", "Ze bezorgen alleen over een veilige verbinding met jouw server. Lukt dat niet, dan wacht je mail bij de ander."],
};
const MIS = { "starttls-not-supported": "Je mailserver bood geen versleuteling aan", "certificate-host-mismatch": "Het certificaat hoort bij een andere naam", "certificate-expired": "Het certificaat was verlopen", "certificate-not-trusted": "Het certificaat werd niet vertrouwd", "sts-policy-fetch-error": "Je beleid was niet op te halen", "sts-policy-invalid": "Je beleid was niet te lezen", "sts-webpki-invalid": "Het certificaat van de pagina met je beleid klopte niet" };
const CSS = `
[data-sec="mailklaar"] .mk-kort { margin: 0 0 12px; padding: 10px 12px; border-radius: var(--hoek-vak, 12px); background: var(--accent-soft); } [data-sec="mailklaar"] p a, .mk-dlg p a { color: var(--accent); }
.mk-dlg details p { overflow-wrap: anywhere; } .mk-dlg details .copyline { margin-bottom: 12px; }`;

function maak({ api, esc, section, metTerugknop }) {
  const root = section("mailklaar", "Klaar voor mail naar buiten"), vouw = {}, stijl = document.createElement("style");
  stijl.textContent = SOEV_CSS + CSS; document.head.append(stijl);
  let d = null, bezig = "";
  const moment = (t) => new Date(t).toLocaleString("nl-NL", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }), dag = (t) => new Date(t).toLocaleDateString("nl-NL", { day: "numeric", month: "long" });
  const chip = (s) => `<span class="sv-merk ${STAND[s][1]}">${STAND[s][0]}</span>`, punten = () => d.uitslag?.punten ?? [], tel = (s) => punten().filter((p) => p.stand === s).length;
  /** Kan je cloud zelf nog iets doen? Dan is dat de grote knop. */
  const moetKlaar = () => !d.beleid || punten().some((p) => p.fix === "klaarzetten");

  function kort() {
    const mis = tel("mis"), dicht = d.open ? "Mail naar buiten staat aan." : "Mail naar buiten is dicht.";
    if (!d.uitslag) return `${dicht} Er is nog niet gekeken of alles klaarstaat.`;
    if (mis) return `${dicht} ${mis === 1 ? "Er is nog 1 punt te doen." : `Er zijn nog ${mis} punten te doen.`}`;
    if (tel("stil")) return `${dicht} Niet alles gaf antwoord. Kijk het straks opnieuw na.`;
    return `${dicht} ${d.open ? "Alles is nagekeken en klopt." : tel("klaar") || tel("letop") ? "Aan onze kant staat alles klaar." : "Alles staat klaar."}`;
  }
  const rij = (p) => `<li><button type="button" data-punt="${esc(p.id)}"><span class="sv-naam"><b>${esc(p.title)}</b></span>${chip(p.stand)}</button></li>`;
  const optie = (id) => `<label class="check os-wijze"><input type="radio" name="kies" value="${id}" ${(d.beleid?.kies ?? "weg") === id ? "checked" : ""} ${d.reden || d.naast ? "disabled" : ""}><span>${KIES[id][0]}<small>${KIES[id][1]}</small></span></label>`;

  function beleid() {
    const b = d.beleid, nee = d.uitslag?.streng.filter((x) => !x.kan) ?? [];
    const straks = b?.kies === "streng" ? b.domeinen.filter((x) => x.modus === "testing").map((x) => x.domein) : [];
    return `<h3 data-state="${KIES[b?.kies ?? "weg"][0]}">Veilige verbinding eisen</h3><p class="muted">Mail naar jou kan onderweg worden afgeluisterd als een ander de versleuteling weghaalt. Hiermee spreek je af dat dat niet meer kan. Dit heet MTA-STS.</p>
      <form data-beleid>${["weg", "proef", "streng"].map(optie).join("")}</form>
      ${d.naast ? "<p>Je mail komt nu nog bij Google binnen. Daarna kun je dit kiezen.</p>" : ""}
      ${b?.kies === "weg" && b.tot > Date.now() ? `<p class="muted">Andere mailservers onthouden je oude keuze nog even. Laat de regels tot ${dag(b.tot)} in je DNS staan.</p>` : ""}
      ${straks.length ? `<p class="muted">Nog op proef: ${esc(straks.join(", "))}. Kijk opnieuw na zodra daar alles goed staat.</p>` : ""}
      ${b?.kies === "proef" && nee.length ? `<p class="muted">Streng kan nu nog niet voor ${esc(nee[0].domein)}. ${esc(nee[0].waarom ?? "")}</p>` : ""}`;
  }
  function verslagen() {
    const v = d.verslagen, n = v.goed + v.mis;
    return `<h3 data-state="${n ? (v.mis ? `${v.mis} keer mis` : "Alles goed") : "Nog geen"}">Verslagen van andere mailservers</h3>
      ${n ? `<p>${esc(`In ${v.dagen} dagen ging het ${v.goed} keer veilig en ${v.mis} keer mis.`)}</p>${v.fouten.length ? `<ul class="feature-list">${v.fouten.map((f) => `<li><span class="grow">${MIS[f.soort] ?? "Er ging iets anders mis"}<small>${f.keer} keer${f.server ? ` · ${esc(f.server)}` : ""}</small></span></li>`).join("")}</ul>` : ""}<p class="muted">Van ${esc(v.van.join(", "))}.</p>` : "<p>Zodra je mail hier binnenkomt, sturen onder meer Google en Microsoft elke dag een verslag: hoe vaak het veilig ging, en wat er misging.</p>"}
      <p class="muted">Er staat niet in wie je mailt. Ze komen niet in je mail. Je cloud bewaart ze ${v.bewaren} dagen; dat kies je bij <a href="#instellingen/afspraken">Regels</a>.</p>`;
  }

  function teken() {
    const u = d.uitslag, knop = moetKlaar() ? ["klaarzetten", "Zet alles klaar"] : ["nakijken", "Opnieuw nakijken"];
    root.innerHTML = `<h2>Klaar voor mail naar buiten</h2><p class="mk-kort" role="status">${bezig || kort()}</p>
      ${d.reden ? `<p>${esc(d.reden)}</p>` : ""}${moetKlaar() && !d.reden ? `<p class="muted">Met één tik maakt je cloud een sleutel voor je handtekening en zet hij het beleid op proef. ${d.zelf ? "Je cloud zet de regels ook in je DNS." : "In je DNS verandert niets."} Mail blijft dicht.</p>` : ""}
      <div class="row-actions"><button type="button" class="${moetKlaar() ? "primary" : "ghost"}" data-doe="${knop[0]}" ${d.reden || bezig ? "disabled" : ""}>${knop[1]}</button></div><p class="error" role="alert"></p>
      ${u ? `<h3 data-state="${tel("mis") ? `${tel("mis")} te doen` : tel("letop") ? "Let op" : "In orde"}">Wat er is nagekeken</h3><ul class="sv-lijst">${u.punten.map(rij).join("")}</ul><p class="muted">Nagekeken op ${moment(u.op)}. Er is geen bericht verstuurd.</p>` : ""}
      ${beleid()}${verslagen()}
      <h3>Als je mail wilt openen</h3><ol>${d.zelf ? "" : "<li>Zet de regels in je DNS. Je vindt ze hierboven, bij De regels in je DNS.</li>"}<li>Kijk hier opnieuw na of alles goed staat.</li><li>Zet mail aan bij <a href="#instellingen/mail">Mailadres en verzenden</a>. Dat vraagt je wachtwoord.</li><li>Mail eerst een paar mensen die je kent. Een nieuwe afzender moet vertrouwen opbouwen.</li></ol>
      ${u?.ips.length ? `<p class="muted">Kijk zelf of je adres op een zwarte lijst staat: zoek ${esc(u.ips.join(", "))} op bij <a href="https://check.spamhaus.org/" target="_blank" rel="noopener noreferrer">Spamhaus</a>. Spamhaus staat niet toe dat je cloud dat voor je doet.</p>` : ""}`;
    foldSections(root, vouw);
  }

  function open(id) {
    const p = punten().find((x) => x.id === id); if (!p) return;
    const regel = (r, i) => `<details><summary>${REGEL[r.id]} · ${NU[r.nu]}</summary><p class="muted">Soort ${esc(r.type)}, naam ${esc(r.naam)}</p><div class="copyline"><input id="mk-${i}" readonly value="${esc(r.waarde)}" aria-label="${esc(REGEL[r.id])}"><button type="button" class="ghost" data-copy="mk-${i}">Kopiëren</button></div>${r.er ? `<p class="muted">Nu staat er: ${esc(r.er)}</p>` : ""}</details>`;
    const v = venster(`<h2>${esc(p.title)}</h2><div>${chip(p.stand)}</div><p>${esc(p.detail)}</p>
      ${p.regels ? `${p.regels.map(regel).join("")}<p class="muted">De regels voor een extra domein staan bij <a href="#instellingen/adressen">Domeinen en adressen</a>.</p>` : ""}${p.fix === "ptr" ? '<div class="row-actions"><button type="button" class="primary" data-ptr>Naam instellen</button></div><p class="error" role="alert"></p>' : ""}`);
    v.classList.add("mk-dlg"); metTerugknop?.(v);
    v.querySelectorAll("p a").forEach((a) => a.addEventListener("click", () => v.close()));
    const ptr = v.querySelector("[data-ptr]");
    if (ptr) ptr.onclick = async () => {
      ptr.disabled = true;
      try { await api("/api/health/fix", { method: "POST", body: { action: "ptr:set" } }); v.close(); await doe("nakijken"); } catch (e) { ptr.disabled = false; v.querySelector(".error").textContent = e.message; }
    };
  }

  async function doe(wat, body) {
    if (bezig) return;
    bezig = "Je cloud kijkt alles na. Dat duurt hooguit een minuut."; teken(); let fout = "";
    try { d = await api(`/api/mailklaar/${wat}`, { method: body ? "PUT" : "POST", ...(body ? { body } : {}) }); } catch (e) { fout = e.message; }
    bezig = ""; teken(); root.querySelector(".error").textContent = fout;
  }
  root.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b?.dataset.punt) open(b.dataset.punt); else if (b?.dataset.doe) void doe(b.dataset.doe); });
  root.addEventListener("change", (e) => { if (e.target.name === "kies") void doe("beleid", { kies: e.target.value }); });
  return { show: async () => { try { d = await api("/api/mailklaar"); teken(); } catch (e) { root.innerHTML = `<h2>Klaar voor mail naar buiten</h2><p class="error" role="alert">${esc(e.message)}</p>`; } } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (deel, naam) => { if (naam === "mailklaar") void deel.show(); } };
