import { icoon } from "/shared/iconen.js";
import { vlag } from "/shared/soevereiniteit.js";
import { tijd } from "/shared/weergave.js";

/**
 * De vier vragen bovenaan Back-uptests (src/zekerheid/backupdoelen.ts): hoe het ervoor staat, en per vraag een venster met elke opslagplaats, hoe vaak
 * je cloud het nakijkt en een knop om het nu te doen.
 */
export const nf = (n) => Number(n).toLocaleString("nl-NL");
export const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", ...(new Date(ms).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
export const moment = (ms) => (new Date(ms).toDateString() === new Date().toDateString() ? `vandaag om ${tijd(ms)}` : `${dag(ms)} om ${tijd(ms)}`);
export const begin = (tekst) => tekst[0].toUpperCase() + tekst.slice(1);
/** Hoe je cloud eruitzag toen er getest werd. */
export const toenZin = (t) => t && `Versie ${t.versie}. Je cloud had toen ${t.servers === 1 ? "1 server" : `${nf(t.servers)} servers`} en ${t.opslag === 1 ? "1 opslagplaats" : `${nf(t.opslag)} opslagplaatsen`}.`;

const TEKST = {
  compleet: { vraag: "Is alles er?", uitleg: "Je cloud legt zijn eigen lijst naast wat er in elke opslagplaats staat. Hij haalt niets op, dus het kost bijna niets. Mist er iets, dan zet hij het er meteen opnieuw neer.", kies: "Hoe vaak" },
  heel: { vraag: "Is alles nog heel?", uitleg: "Elke dag haalt je cloud een deel van je bestanden op uit elke opslagplaats, en kijkt of ze nog precies hetzelfde zijn. Is er een stuk, dan zet hij een goed exemplaar terug.", kies: "Alles een keer nagekeken" },
  terug: { vraag: "Krijg ik mijn cloud terug?", uitleg: "Je cloud haalt alles terug uit één opslagplaats, op een aparte plek, en kijkt elk bestand na. De opslagplaatsen komen om de beurt. Een nieuwe is meteen aan de beurt.", kies: "Hoe vaak" },
  ramp: { vraag: "Ook zonder mijn servers?", uitleg: "Een oefening op een tijdelijke server buiten je cloud. Je cloud moet daar terugkomen uit alleen een opslagplaats, zonder hulp van je eigen servers." },
};
const VAAK = { 0: "Nooit vanzelf", 1: "Elke dag", 3: "Elke drie dagen", 7: "Elke week", 14: "Elke twee weken", 30: "Elke maand", 60: "Elke twee maanden", 90: "Elk kwartaal", 180: "Elk half jaar", 365: "Elk jaar" };
const BINNEN = { 14: "Binnen twee weken", 30: "Binnen een maand", 60: "Binnen twee maanden", 90: "Binnen een kwartaal", 180: "Binnen een half jaar" };
const MERK = {
  goed: ["goed", "Goed"], mis: ["slecht", "Niet goed"], stil: ["matig", "Geen antwoord"], wacht: ["matig", "Nog niet klaar"], leeg: ["matig", "Leeg"], nooit: ["matig", "Nog niet"], deels: ["matig", "Deels"], oud: ["matig", "Te lang geleden"],
};
const merk = (s) => { const [k, t] = MERK[s ?? "nooit"]; return `<span class="sv-merk ${k}">${t}</span>`; };

/** Wat er op één opslagplaats uitkwam, in gewone woorden. */
function zin(id, p) {
  if (!p.stand) return id === "terug" ? "Nog niet aan de beurt geweest." : "Nog niet nagekeken.";
  if (p.stand === "stil") return "Deze opslagplaats gaf geen antwoord. Je cloud probeert het later opnieuw.";
  if (p.stand === "leeg") return "Er stond nog niets in je cloud, dus er viel niets te testen.";
  if (id === "terug" || id === "ramp") return p.stand === "goed" ? `Alles kwam terug, ${moment(p.at)}.` : p.gelukt ? `Mislukt, ${moment(p.at)}. De laatste keer dat het lukte was ${moment(p.gelukt)}.` : `Mislukt, ${moment(p.at)}.`;
  if (id === "compleet") {
    if (p.stand === "goed") return `Alle ${nf(p.totaal)} bestanden staan er, en de database is bij.`;
    if (p.stand === "wacht") return [p.onderweg && `Nog onderweg: ${nf(p.onderweg)} van ${nf(p.totaal)} bestanden.`, p.achter && `De database is nog niet helemaal bij.`].filter(Boolean).join(" ") || "Deze opslagplaats wordt nog gevuld.";
    return [p.mist && `Er ontbreken ${nf(p.mist)} van ${nf(p.totaal)} bestanden. Je cloud zet ze er opnieuw neer.`, p.stuk && `Beschadigd: ${nf(p.stuk)}.`, p.achter && `De database mist ${nf(p.achter)} wijzigingen.`].filter(Boolean).join(" ") || "Hier staat geen volledige back-up.";
  }
  const deel = p.deel >= 1 ? "Alles is een keer nagekeken." : `Nu ${Math.floor(100 * (p.deel ?? 0))}% van alles nagekeken. De rest volgt.`;
  if (p.stand === "mis") return `Beschadigd: ${nf(p.stuk)}. Ontbreekt: ${nf(p.mist)}. Een goed exemplaar terugzetten lukte niet.`;
  return p.hersteld ? `Opnieuw neergezet omdat ze stuk of weg waren: ${nf(p.hersteld)}. ${deel}` : deel;
}

/** Eén regel onder de vraag. */
function kort(d) {
  if (d.bezig) return d.bezig.van ? `Nu bezig: ${nf(d.bezig.gedaan)} van ${nf(d.bezig.van)} bestanden` : "Nu bezig";
  const mis = d.plekken.filter((p) => p.stand === "mis" || p.stand === "stil");
  if (mis.length) return mis.map((p) => p.naam).join(", ");
  if (d.stand === "nooit") return d.volgende === 0 ? "Begint binnen een kwartier" : "Nog geen uitslag";
  if (d.id === "heel" && d.plekken.length) { const deel = Math.min(...d.plekken.map((p) => p.deel ?? 0)); return deel >= 1 ? "Alles is een keer nagekeken" : `${Math.floor(100 * deel)}% nagekeken, de rest volgt`; }
  return d.gelukt ? begin(moment(d.gelukt)) : "Nog geen uitslag";
}
function wanneer(d) {
  if (d.id === "ramp" || d.bezig) return "";
  if (d.volgende === null) return d.id === "terug" ? "De volgende keer begint zodra alles op elke opslagplaats staat." : "";
  const straks = d.volgende > Date.now(), dagen = d.volgende - Date.now() > 36 * 3600e3;
  if (d.plek) return !straks ? `${d.plek} is nu aan de beurt. Dat begint binnen een kwartier.` : dagen ? `${d.plek} is de volgende, rond ${dag(d.volgende)}.` : `${d.plek} is de volgende, ${moment(d.volgende)}.`;
  return !straks ? "De volgende keer begint binnen een kwartier." : `De volgende keer is ${moment(d.volgende)}.`;
}

/** Hoe het er in het geheel voor staat; de oefening buiten je cloud telt niet mee, want die is er niet altijd. */
export function samen(doelen) {
  const l = doelen.filter((d) => d.id !== "ramp");
  if (l.some((d) => d.stand === "mis")) return ["fail", "Er is iets mis met je back-up", "Tik hieronder op de vraag om te zien wat."];
  if (l.every((d) => d.stand === "goed")) return ["ok", "Je back-up werkt", "Alles staat er, is heel en is terug te halen."];
  return ["warn", "Nog niet alles is bewezen", "Je cloud is er vanzelf mee bezig."];
}
export const doelRijen = (doelen, esc) => `<ul class="meer-group" data-doelen>${doelen.map((d) => `<li><button type="button" class="meer-row" data-doel="${d.id}"><span class="grow">${TEKST[d.id].vraag}<small>${esc(kort(d))}</small></span>${merk(d.stand)}${icoon("rechts", "chev")}</button></li>`).join("")}</ul>`;

/** Het venster van één vraag. `haal`: haalt het scherm opnieuw op en geeft de doelen terug. */
export function maakDoelvenster({ api, esc, haal, kijkMee }) {
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "backupdoelDlg"; document.body.append(dialog);
  let d = null, eerder = null;
  const naam = (p) => `${vlag(p.land)} ${esc(p.naam)}`;
  function keuze() {
    if (!TEKST[d.id].kies) return "";
    const woorden = d.id === "heel" ? BINNEN : VAAK, optie = (w, t, aan) => `<option value="${w}" ${aan ? "selected" : ""}>${t}</option>`;
    return `<label>${TEKST[d.id].kies}<select name="dagen">${optie("", `Volgens je profiel (${woorden[d.standaard].toLowerCase()})`, !d.eigen)}${d.keuzes.map((n) => optie(n, woorden[n], d.eigen && n === d.dagen)).join("")}</select></label>`;
  }
  function vroeger() {
    if (!eerder) return "";
    return `<h4>Eerdere keren</h4><ul class="feature-list">${eerder.tests.map((t) => `<li><span class="grow">${esc(begin(moment(t.at)))}${t.plekken.filter((p) => p.stand !== "goed" || p.hersteld).map((p) => `<small>${naam(p)}: ${esc(zin(d.id, { ...p, deel: 1 }))}</small>`).join("")}${t.toen ? `<small>${esc(toenZin(t.toen))}</small>` : ""}</span>${merk(t.stand)}</li>`).join("")}</ul>
      ${eerder.aantal > eerder.tests.length ? `<button type="button" class="ghost" data-meer>Meer laten zien</button>` : ""}`;
  }
  function teken(melding = "", fout = false) {
    const t = TEKST[d.id], licht = d.id === "compleet" || d.id === "heel";
    dialog.innerHTML = `<h3>${t.vraag}</h3><p class="muted">${t.uitleg}</p>
      ${d.plekken.length ? `<ul class="feature-list">${d.plekken.map((p) => `<li><span class="grow">${naam(p)}<small>${esc(zin(d.id, p))}</small></span>${merk(p.stand)}</li>`).join("")}</ul>` : d.id === "ramp" ? "<p>Deze oefening is nog niet gedaan.</p>" : "<p>Er is nog geen back-up gekoppeld.</p>"}
      ${wanneer(d) ? `<p>${esc(wanneer(d))}</p>` : ""}${keuze()}
      <p class="form-msg ${fout ? "error" : "ok"}" role="status">${esc(melding)}</p>${vroeger()}
      <div class="row">${licht && !eerder && d.plekken.some((p) => p.at) ? `<button type="button" class="ghost" data-eerder>Geschiedenis</button>` : ""}<span class="grow"></span>${d.id === "ramp" || !d.plekken.length ? "" : `<button type="button" class="ghost" data-nu ${d.bezig ? "disabled" : ""}>${d.bezig ? "Bezig" : "Nu testen"}</button>`}<button type="button" class="primary" data-close>Sluiten</button></div>`;
  }
  const opnieuw = async (melding) => { d = (await haal()).find((x) => x.id === d.id); teken(melding); };
  dialog.addEventListener("click", async (e) => {
    if (e.target === dialog || e.target.closest("[data-close]")) return dialog.close();
    const b = e.target.closest("[data-nu], [data-eerder], [data-meer]"); if (!b) return;
    b.disabled = true;
    try {
      if ("nu" in b.dataset) { await api(`/api/backuptests/${d.id}/nu`, { method: "POST" }); await opnieuw(d.id === "terug" ? "De test is gestart. Met veel foto's kan hij uren duren; je cloud werkt gewoon door." : "De test is gestart. De uitslag komt hier vanzelf te staan."); return kijkMee(); }
      const n = await api(`/api/backuptests/${d.id}${eerder ? `?voor=${eerder.tests.at(-1).id}` : ""}`);
      eerder = { aantal: n.aantal, tests: [...(eerder?.tests ?? []), ...n.tests] }; teken();
    } catch (err) { teken(err.message, true); }
  });
  dialog.addEventListener("change", async (e) => {
    if (e.target.name !== "dagen") return;
    try { await api(`/api/backuptests/${d.id}`, { method: "PATCH", body: { dagen: e.target.value === "" ? null : Number(e.target.value) } }); await opnieuw("Opgeslagen."); } catch (err) { teken(err.message, true); }
  });
  return {
    open(doel) { d = doel; eerder = null; teken(); dialog.showModal(); },
    /** De stand liep verder terwijl het venster open is. */
    bij(doelen) { if (!dialog.open || dialog.contains(document.activeElement) && document.activeElement.tagName === "SELECT") return; const n = doelen.find((x) => x.id === d.id); if (n && JSON.stringify(n) !== JSON.stringify(d)) { const klaar = d.bezig && !n.bezig; d = n; teken(klaar ? "De test is klaar." : ""); } },
  };
}
