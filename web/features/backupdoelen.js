import { icoon } from "/shared/iconen.js";
import { vlag } from "/shared/soevereiniteit.js";
import { tijd } from "/shared/weergave.js";

/**
 * De vijf vragen bovenaan Back-uptests (src/zekerheid/backupdoelen.ts): hoe het ervoor staat, en per vraag een venster met elke opslagplaats, hoe vaak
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
  heel: { vraag: "Is alles nog heel?", uitleg: "Elke dag haalt je cloud een deel van je bestanden op uit elke opslagplaats, en kijkt of ze nog precies hetzelfde zijn. Is er een stuk, dan zet hij een goed exemplaar terug. Kost ophalen ergens geld, dan leest hij het daar elk half jaar, zolang een andere plek klopt.", kies: "Alles een keer nagekeken" },
  terug: { vraag: "Krijg ik mijn cloud terug?", uitleg: "Je cloud haalt alles terug uit één opslagplaats, op een aparte plek, en kijkt elk bestand na. De opslagplaatsen komen om de beurt. Een nieuwe is meteen aan de beurt.", kies: "Hoe vaak" },
  ramp: { vraag: "Ook zonder mijn servers?", uitleg: "Je cloud huurt een lege server en komt daar terug uit alleen een opslagplaats. Dan komt er een reserve bij, valt de eerste server uit en moet de reserve het overnemen. Kan je opslag meebeslissen, dan is daar geen derde server bij nodig. Daarna gaat alles weer weg. Je eigen servers en je adres doen niet mee, en er gaat niets naar buiten.", kies: "Hoe vaak" },
  hack: { vraag: "Ook na een inbraak?", uitleg: "Je cloud speelt een inbraak na, in een tijdelijke map met verzonnen gegevens. Hij overschrijft en wist daar alles, zoals een inbreker zou doen. Dan kijkt hij of alles terugkomt. Aan je echte back-up komt hij niet, en het kost bijna niets.", kies: "Hoe vaak" },
};
/** De stappen van een oefening, zoals ze in cluster/oefening/regie.ts heten. */
const STAPPEN = [[["eerste"], "Een lege server huren"], [["terug"], "Je cloud terughalen en openen"], [["tweede", "bij"], "Een reserve erbij"], [["uitval"], "De eerste server laten uitvallen"], [["opruimen"], "Alles opruimen"]];
const DEEL = { database: "Haalt de database terug", bestanden: "Haalt de bestanden terug", starten: "Opent alle onderdelen", aansluiten: "De reserve haalt alles op", bij: "De reserve heeft alles" };
export const WAAROM = {
  aanbieder: "Je cloud kan nu nergens zelf een server huren. Koppel een aanbieder bij Mijn clouds, dan kan het wel.",
  opslag: "Hiervoor is een opslagplaats bij een aanbieder nodig. Koppel er een bij Mijn clouds, dan kan het wel.",
  leeg: "Je cloud is nog leeg, dus er valt nog niets te oefenen.",
  bewijs: "Dit begint zodra een volledige proef is gelukt. Die hoort bij de vraag hierboven: krijg ik mijn cloud terug?",
  prijs: "De prijs van een server is nu niet bekend. Zonder prijs begint je cloud er niet aan.",
  bezig: "Je cloud is nog bezig met een update of met je servers. Daarna kan het.",
};
export const geld = (n) => Number(n).toLocaleString("nl-NL", { style: "currency", currency: "EUR" });
export const hoelang = (ms) => { const s = Math.round(ms / 1000); return s === 1 ? "1 seconde" : s < 90 ? `${s} seconden` : s < 7200 ? `${Math.round(s / 60)} minuten` : `${Math.floor(s / 3600)} uur en ${Math.round((s % 3600) / 60)} minuten`; };
const VAAK = { 0: "Nooit vanzelf", 1: "Elke dag", 3: "Elke drie dagen", 7: "Elke week", 14: "Elke twee weken", 30: "Elke maand", 60: "Elke twee maanden", 90: "Elk kwartaal", 180: "Elk half jaar", 365: "Elk jaar" };
const BINNEN = { 14: "Binnen twee weken", 30: "Binnen een maand", 60: "Binnen twee maanden", 90: "Binnen een kwartaal", 180: "Binnen een half jaar" };
const MERK = {
  goed: ["goed", "Goed"], mis: ["slecht", "Niet goed"], stil: ["matig", "Geen antwoord"], wacht: ["matig", "Nog niet klaar"], leeg: ["matig", "Leeg"], nooit: ["matig", "Nog niet"], deels: ["matig", "Deels"], oud: ["matig", "Te lang geleden"],
};
export const merk = (s) => { const [k, t] = MERK[s ?? "nooit"]; return `<span class="sv-merk ${k}">${t}</span>`; };

/** Bij de nagespeelde inbraak: waarom een back-up niet meedoet, of wat er niet goed was. */
const HACK = {
  zonder: "Deze opslagplaats bewaart geen oude versies. Na een inbraak heb je er dus niets aan.",
  zicht: "Je cloud mag hier geen oude versies bekijken, dus hij kan dit niet oefenen.",
  wisbaar: "Je servers kunnen hier oude versies voorgoed wissen, en een inbreker dan ook. Kijk in Beheer of deze back-up op slot kan.",
};
const nietMee = (p) => p.waarom === "zonder" || p.waarom === "zicht", NIET_MEE = `<span class="sv-merk matig">Telt niet mee</span>`;
/** Wat er op één opslagplaats uitkwam, in gewone woorden. */
function zin(id, p) {
  if (!p.stand) return id === "terug" ? "Nog niet aan de beurt geweest." : "Nog niet nagekeken.";
  if (p.stand === "stil") return "Deze opslagplaats gaf geen antwoord. Je cloud probeert het later opnieuw.";
  if (id === "hack") return HACK[p.waarom] ?? (p.stand === "goed" ? `Alles kwam terug, ${moment(p.at)}. Voorgoed wissen lukte niet.` : `Niet alles kwam terug, ${moment(p.at)}. Ontbreekt: ${nf(p.mist ?? 0)}. Beschadigd: ${nf(p.stuk ?? 0)}.`);
  if (p.stand === "leeg") return "Er stond nog niets in je cloud, dus er viel niets te testen.";
  if (p.stand === "goed" && p.stil) return `Alles kwam terug, ${moment(p.at)}. De reserve nam het na ${hoelang(p.stil)} over.`;
  if (id === "terug" || id === "ramp") return p.stand === "goed" ? `Alles kwam terug, ${moment(p.at)}.` : p.gelukt ? `Mislukt, ${moment(p.at)}. De laatste keer dat het lukte was ${moment(p.gelukt)}.` : `Mislukt, ${moment(p.at)}.`;
  if (id === "compleet") {
    if (p.stand === "goed") return `Alle ${nf(p.totaal)} bestanden staan er, en de database is bij.`;
    if (p.stand === "wacht") return [p.onderweg && `Nog onderweg: ${nf(p.onderweg)} van ${nf(p.totaal)} bestanden.`, p.achter && `De database is nog niet helemaal bij.`].filter(Boolean).join(" ") || "Deze opslagplaats wordt nog gevuld.";
    return [p.mist && `Er ontbreken ${nf(p.mist)} van ${nf(p.totaal)} bestanden. Je cloud zet ze er opnieuw neer.`, p.stuk && `Beschadigd: ${nf(p.stuk)}.`, p.achter && `De database mist ${nf(p.achter)} wijzigingen.`].filter(Boolean).join(" ") || "Hier staat geen volledige back-up.";
  }
  const deel = p.deel >= 1 ? "Alles is een keer nagekeken." : `Nu ${Math.floor(100 * (p.deel ?? 0))}% van alles nagekeken. De rest volgt.`;
  if (p.stand === "mis") return `Beschadigd: ${nf(p.stuk)}. Ontbreekt: ${nf(p.mist)}. Een goed exemplaar terugzetten lukte niet.`;
  return [p.hersteld && `Opnieuw neergezet omdat ze stuk of weg waren: ${nf(p.hersteld)}.`, deel, p.later && `Nu overgeslagen omdat ophalen hier geld kost: ${nf(p.later)}.`, p.archiefproef && archief(p.archiefproef)].filter(Boolean).join(" ");
}

/** Uit het archief leest je cloud elk kwartaal een paar bestanden (cluster/archiefproef.ts). */
const archief = ({ at, goed, mis }) => (mis ? `Op ${dag(at)} haalde je cloud een paar bestanden uit het archief. Niet goed: ${nf(mis)}.` : goed === 1 ? `Op ${dag(at)} haalde je cloud een bestand uit het archief. Het was heel.` : `Op ${dag(at)} haalde je cloud ${nf(goed)} bestanden uit het archief. Ze waren heel.`);

/** Eén regel onder de vraag. */
function kort(d) {
  if (d.bezig) return d.bezig.van ? `Nu bezig: ${nf(d.bezig.gedaan)} van ${nf(d.bezig.van)} bestanden` : "Nu bezig";
  const mis = d.plekken.filter((p) => p.stand === "mis" || p.stand === "stil");
  if (mis.length) return mis.map((p) => p.naam).join(", ");
  if ((d.id === "ramp" || d.id === "hack") && d.stand === "nooit") return "Nog niet geoefend";
  if (d.id === "hack" && d.stand === "leeg") return "Geen back-up die oude versies bewaart";
  if (d.stand === "nooit") return d.volgende === 0 ? "Begint binnen een kwartier" : "Nog geen uitslag";
  if (d.id === "heel" && d.plekken.length) { const deel = Math.min(...d.plekken.map((p) => p.deel ?? 0)); return deel >= 1 ? "Alles is een keer nagekeken" : `${Math.floor(100 * deel)}% nagekeken, de rest volgt`; }
  return d.gelukt ? begin(moment(d.gelukt)) : "Nog geen uitslag";
}
function wanneer(d) {
  if (d.bezig) return "";
  if (d.id === "ramp") return d.volgende === null ? "" : d.volgende > Date.now() ? `De volgende oefening is rond ${dag(d.volgende)}.` : "Je cloud begint er zelf aan zodra het kan.";
  if (d.id === "hack") return d.volgende === null ? (d.stand === "nooit" && d.dagen ? "Dit begint zodra een volledige proef is gelukt." : "") : d.volgende > Date.now() ? `De volgende oefening is rond ${dag(d.volgende)}.` : "Je cloud begint er binnen een kwartier aan.";
  if (d.volgende === null) return d.id === "terug" ? "De volgende keer begint zodra alles op elke opslagplaats staat." : "";
  const straks = d.volgende > Date.now(), dagen = d.volgende - Date.now() > 36 * 3600e3;
  if (d.plek) return !straks ? `${d.plek} is nu aan de beurt. Dat begint binnen een kwartier.` : dagen ? `${d.plek} is de volgende, rond ${dag(d.volgende)}.` : `${d.plek} is de volgende, ${moment(d.volgende)}.`;
  return !straks ? "De volgende keer begint binnen een kwartier." : `De volgende keer is ${moment(d.volgende)}.`;
}

/** Hoe het er in het geheel voor staat. De oefeningen tellen alleen mee als het misging: niet iedereen kan of wil ze doen. */
export function samen(doelen, overstap) {
  const l = doelen.filter((d) => !isOefening(d));
  if (l.some((d) => d.stand === "mis")) return ["fail", "Er is iets mis met je back-up", "Tik hieronder op de vraag om te zien wat."];
  if (l.every((d) => d.stand === "goed") && doelen.some((d) => d.id === "ramp" && d.stand === "mis")) return ["warn", "Je back-up werkt, de oefening nog niet", "Zonder je eigen servers ging er iets mis."];
  if (l.every((d) => d.stand === "goed") && overstap?.stand === "mis") return ["warn", "Je back-up werkt, de oefening nog niet", "Bij het verdergaan bij een andere aanbieder ging er iets mis."];
  if (l.every((d) => d.stand === "goed") && doelen.some((d) => d.id === "hack" && d.stand === "mis")) return ["warn", "Je back-up werkt, maar nog niet na een inbraak", "Tik op Ook na een inbraak om te zien wat er nog mist."];
  if (l.every((d) => d.stand === "goed")) return ["ok", "Je back-up werkt", "Alles staat er, is heel en is terug te halen."];
  return ["warn", "Nog niet alles is bewezen", "Je cloud is er vanzelf mee bezig."];
}
/** De oefeningen, naast de drie vragen over je back-up zelf. */
export const isOefening = (d) => d.id === "ramp" || d.id === "hack";
/** `erbij`: nog een rij onderaan (overstapoefening.js). */
export const doelRijen = (doelen, esc, erbij = "") => `<ul class="meer-group" data-doelen>${doelen.map((d) => `<li><button type="button" class="meer-row" data-doel="${d.id}"><span class="grow">${TEKST[d.id].vraag}<small>${esc(kort(d))}</small></span>${d.id === "hack" && d.stand === "leeg" ? NIET_MEE : merk(d.stand)}${icoon("rechts", "chev")}</button></li>`).join("")}${erbij}</ul>`;

/** Het venster van één vraag. `haal`: haalt het scherm opnieuw op en geeft de doelen terug. */
export function maakDoelvenster({ api, esc, haal, kijkMee }) {
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "backupdoelDlg"; document.body.append(dialog);
  let d = null, eerder = null, oefen = null;
  const naam = (p) => `${vlag(p.land)} ${esc(p.naam)}`;
  function keuze() {
    if (!TEKST[d.id].kies) return "";
    const woorden = d.id === "heel" ? BINNEN : VAAK, optie = (w, t, aan) => `<option value="${w}" ${aan ? "selected" : ""}>${t}</option>`;
    return `<label>${TEKST[d.id].kies}<select name="dagen">${optie("", `Volgens je profiel (${woorden[d.standaard].toLowerCase()})`, !d.eigen)}${d.keuzes.map((n) => optie(n, woorden[n], d.eigen && n === d.dagen)).join("")}</select></label>`;
  }
  /** Alleen bij de oefening: hoe ver hij is, of wat hij nu zou kosten. */
  function oefening() {
    if (!oefen) return `<p class="muted">Bezig met laden…</p>`;
    const { bezig: b, waarom, prijs, plek, grens, grenzen } = oefen;
    if (b) {
      const nu = STAPPEN.findIndex(([f]) => f.includes(b.fase));
      return `<p>Begonnen ${esc(moment(b.begin))}, in ${esc(b.plek)}. Je cloud komt terug uit ${esc(b.bron)}.${prijs ? ` Dit kost hooguit ${geld(prijs)}.` : ""}</p><ul class="feature-list" data-stappen>${STAPPEN.map(([, t], i) => `<li><span class="grow">${t}${i === nu && DEEL[b.stap] ? `<small>${DEEL[b.stap]}${b.van ? `: ${nf(b.gedaan ?? 0)} van ${nf(b.van)}` : ""}</small>` : ""}</span>${i < nu ? `<span class="sv-merk goed">Klaar</span>` : i === nu ? `<span class="sv-merk">Bezig</span>` : ""}</li>`).join("")}</ul>`;
    }
    const kost = waarom === "grens" ? `Een oefening kost nu ongeveer ${geld(prijs)}. Dat is meer dan je grens.` : waarom ? WAAROM[waarom] : `Een oefening kost nu ongeveer ${geld(prijs)}, in ${esc(plek)}.`;
    return `<p>${kost}</p><label>Hooguit per keer<select name="grens">${grenzen.map((n) => `<option value="${n}" ${n === grens ? "selected" : ""}>${geld(n)}</option>`).join("")}</select></label>`;
  }
  async function haalOefening() { if (d.id === "ramp") oefen = await api("/api/backuptests/oefening"); }
  function vroeger() {
    if (!eerder) return "";
    return `<h4>Eerdere keren</h4><ul class="feature-list">${eerder.tests.map((t) => `<li><span class="grow">${esc(begin(moment(t.at)))}${t.plekken.filter((p) => (p.stand !== "goed" && !nietMee(p)) || p.hersteld).map((p) => `<small>${naam(p)}: ${esc(zin(d.id, { ...p, deel: 1 }))}</small>`).join("")}${t.toen ? `<small>${esc(toenZin(t.toen))}</small>` : ""}</span>${merk(t.stand)}</li>`).join("")}</ul>
      ${eerder.aantal > eerder.tests.length ? `<button type="button" class="ghost" data-meer>Meer laten zien</button>` : ""}`;
  }
  function teken(melding = "", fout = false) {
    const t = TEKST[d.id], licht = d.id === "compleet" || d.id === "heel" || d.id === "hack";
    dialog.innerHTML = `<h3>${t.vraag}</h3><p class="muted">${t.uitleg}</p>
      ${d.plekken.length ? `<ul class="feature-list">${d.plekken.map((p) => `<li><span class="grow">${naam(p)}<small>${esc(zin(d.id, p))}</small></span>${nietMee(p) ? NIET_MEE : merk(p.stand)}</li>`).join("")}</ul>` : d.id === "ramp" || d.id === "hack" ? "" : "<p>Er is nog geen back-up gekoppeld.</p>"}
      ${wanneer(d) ? `<p>${esc(wanneer(d))}</p>` : ""}${d.id === "ramp" ? oefening() : ""}${d.id === "ramp" && (!oefen || oefen.bezig) ? "" : keuze()}
      <p class="form-msg ${fout ? "error" : "ok"}" role="status">${esc(melding)}</p>${vroeger()}
      <div class="row">${licht && !eerder && d.plekken.some((p) => p.at) ? `<button type="button" class="ghost" data-eerder>Geschiedenis</button>` : ""}<span class="grow"></span>${d.id === "ramp" ? oefenKnop() : !d.plekken.length && d.id !== "hack" ? "" : `<button type="button" class="ghost" data-nu ${d.bezig ? "disabled" : ""}>${d.bezig ? "Bezig" : d.id === "hack" ? "Nu oefenen" : "Nu testen"}</button>`}<button type="button" class="primary" data-close>Sluiten</button></div>`;
  }
  const oefenKnop = () => (!oefen || oefen.bezig?.fase === "opruimen" ? "" : oefen.bezig ? `<button type="button" class="ghost" data-stop>Stoppen</button>` : `<button type="button" class="ghost" data-nu ${oefen.waarom ? "disabled" : ""}>Nu oefenen</button>`);
  const opnieuw = async (melding) => { d = (await haal()).find((x) => x.id === d.id); await haalOefening(); teken(melding); };
  dialog.addEventListener("click", async (e) => {
    if (e.target === dialog || e.target.closest("[data-close]")) return dialog.close();
    const b = e.target.closest("[data-nu], [data-stop], [data-eerder], [data-meer]"); if (!b) return;
    b.disabled = true;
    try {
      if ("stop" in b.dataset) { await api("/api/backuptests/ramp/stop", { method: "POST" }); return await opnieuw("De oefening stopt. De tijdelijke servers gaan weg."); }
      if ("nu" in b.dataset) { await api(`/api/backuptests/${d.id}/nu`, { method: "POST" }); await opnieuw(d.id === "terug" ? "De test is gestart. Met veel foto's kan hij uren duren; je cloud werkt gewoon door." : d.id === "ramp" ? "De oefening begint zo. Je cloud werkt gewoon door; je hoeft dit scherm niet open te houden." : d.id === "hack" ? "De oefening is begonnen. Hij duurt ongeveer een minuut." : "De test is gestart. De uitslag komt hier vanzelf te staan."); return kijkMee(); }
      const n = await api(`/api/backuptests/${d.id}${eerder ? `?voor=${eerder.tests.at(-1).id}` : ""}`);
      eerder = { aantal: n.aantal, tests: [...(eerder?.tests ?? []), ...n.tests] }; teken();
    } catch (err) { teken(err.message, true); }
  });
  dialog.addEventListener("change", async (e) => {
    const { name, value } = e.target; if (name !== "dagen" && name !== "grens") return;
    try { await api(`/api/backuptests/${d.id}`, { method: "PATCH", body: { [name]: value === "" ? null : Number(value) } }); await opnieuw("Opgeslagen."); } catch (err) { teken(err.message, true); }
  });
  return {
    open(doel) { d = doel; eerder = oefen = null; teken(); dialog.showModal(); haalOefening().then(() => { if (d === doel && d.id === "ramp") teken(); }).catch((err) => teken(err.message, true)); },
    /** De stand liep verder terwijl het venster open is. */
    bij(doelen) { if (!dialog.open || dialog.contains(document.activeElement) && document.activeElement.tagName === "SELECT") return; const n = doelen.find((x) => x.id === d.id); if (!n || (JSON.stringify(n) === JSON.stringify(d) && !(n.id === "ramp" && n.bezig))) return; const klaar = d.bezig && !n.bezig; d = n; haalOefening().then(() => { if (d === n) teken(klaar ? n.id === "ramp" || n.id === "hack" ? "De oefening is klaar." : "De test is klaar." : ""); }).catch(() => { /* bij de volgende keer weer */ }); },
  };
}
