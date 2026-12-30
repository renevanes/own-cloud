import { icoon } from "/shared/iconen.js";
import { keus, leeg } from "/shared/deelscherm.js";
import { euro } from "/shared/werkgetallen.js";
import { dag } from "./woorden.js";

/** Het eerste scherm: hoe het ervoor staat, en wat er te doen is. */
export function maakOverzicht(ctx) {
  const { st, esc, mag, regel, knop, ds, zet, lees, teken, ga } = ctx;
  const tegel = (naar, n, tekst) => `<a class="vg-tegel" href="#deel/vereniging/${naar}"><b>${n}</b><small>${tekst}</small></a>`;
  const ZO = () => regel("#deel/vereniging/zo", "lamp", "Zo doe je het", "Wat er bij jouw functie in een jaar terugkomt");
  function doen(c, m) {
    const v = st.v, t = v.tel, uit = [];
    for (const w of v.wissel) uit.push(regel(`#deel/vereniging/overdracht/${w.id}`, "verhuis", w.rol === "nieuw" ? `Je neemt een functie over: ${esc(w.functie)}` : `Overdracht: ${esc(w.functie)}`, w.weg ? `${esc(w.naar)} neemt het over` : `${esc(w.van)} draagt over aan ${esc(w.naar)}, op ${dag(w.dag)}`));
    for (const a of v.aftredend) uit.push(regel("#deel/vereniging/bestuur", "persoon-erbij", `Zoek een opvolger: ${esc(a.functie)}`, `${esc(a.naam)} treedt af op ${dag(a.tot)}`));
    if (c?.tel.laatN) uit.push(regel("#deel/vereniging/contributie/laat", "klok", "Wie te laat is met betalen", `${c.tel.laatN === 1 ? "Eén bedrag" : `${c.tel.laatN} bedragen`}, samen ${euro(c.tel.laat)}`));
    if (c?.bank && mag("geld")) uit.push(regel("#deel/vereniging/contributie/bank", "vraagteken", c.bank === 1 ? "Eén betaling om uit te zoeken" : `${c.bank} betalingen om uit te zoeken`, "Van het bankafschrift, met een voorstel erbij"));
    if (c && !c.rondes.length && t?.leden && mag("geld")) uit.push(regel("#deel/vereniging/contributie", "munt", "Contributie innen", "Je cloud rekent uit wat ieder lid betaalt"));
    if (t && mag("leden")) {
      if (t.nakijken) uit.push(regel("nakijken", "gezond", t.nakijken === 1 ? "Eén lid om na te kijken" : `${t.nakijken} leden om na te kijken`, "Er mist iets, of de leeftijd past niet meer bij de soort"));
      if (t.per.some((p) => p.id === null)) uit.push(regel("nakijken", "personen", "Leden zonder soort", "Kies wat voor lid ze zijn"));
    }
    if (m?.stand === "gestopt") uit.push(regel(`#deel/vereniging/mail/${m.id}`, "mail", "Een bericht is niet helemaal verstuurd", esc(m.onderwerp)));
    if (t?.jubileum) uit.push(regel("jubileum", "kroon", t.jubileum === 1 ? "Eén jubileum dit jaar" : `${t.jubileum} jubilea dit jaar`, "Wie 10, 25, 40 of 50 jaar lid is"));
    if ((mag("geld") || mag("bestuur")) && !v.gegevens.iban) uit.push(regel("rekening", "munt", "Vul de rekening van de vereniging in", "Daar komt de contributie op"));
    return uit;
  }
  async function html() {
    if (!st.v) return st.alles.eigenaar ? leeg("personen", "Houd hier je leden bij, met wie er in het bestuur zit en wat er elk jaar terugkomt.", knop("begin", "plus", "Vereniging toevoegen", "primary")) : leeg("personen", "Hier staat de vereniging waar je in het bestuur zit. Je zit nu nog nergens in het bestuur.");
    const v = st.v, t = v.tel, kies = st.alles.lijst.length > 1 ? `<label class="vg-kies"><span class="sr">Welke vereniging</span><select name="welke">${st.alles.lijst.map((x) => `<option value="${x.id}" ${x.id === v.id ? "selected" : ""}>${esc(x.naam)}</option>`).join("")}</select></label>` : `<h3 class="vg-naam">${esc(v.naam)}</h3>`;
    if (!v.mag.length && v.wissel.length) return `${kies}<ul class="files-acts">${doen(null, null).join("")}</ul>`;
    if (!v.mag.length) return `${kies}${leeg("slot", st.alles.eigenaar ? "Jij beheert deze cloud, maar hebt geen functie in het bestuur. Daarom zie je de leden niet. Wel regel je wie welke functie heeft." : "Je zit in de groep van het bestuur, maar hebt nog geen functie. Vraag iemand van het bestuur om je die te geven.", `<a class="btn primary" href="#deel/vereniging/bestuur">${icoon("personen")}Naar het bestuur</a>`)}`;
    if (t && !t.leden && !t.oud && mag("leden")) return `${kies}${leeg("personen", "Er staan nog geen leden in. Heb je een lijst uit een ander programma of uit Excel? Lees die in één keer in.", `${knop("inlezen", "upload", "Ledenlijst inlezen", "primary")}<a class="btn ghost" href="#deel/vereniging/leden/nieuw">${icoon("persoon-erbij")}Eerste lid toevoegen</a>`)}`;
    const [c, m] = await Promise.all([mag("geld-zien") ? lees("/contributie").catch(() => null) : null, mag("mail") ? lees("/post", { aantal: 1 }).catch(() => null) : null]), punten = doen(c, m?.items[0]); return `${kies}<p class="muted vg-wie">${v.functies.map(esc).join(", ")}</p>
      ${t ? `<div class="vg-tegels">${tegel("leden", t.leden, t.leden === 1 ? "lid" : "leden")}${tegel("leden/nieuw-dit-jaar", t.nieuw, "nieuw dit jaar")}${tegel("leden/gaat-weg", t.weg, "gaan weg")}</div>` : ""}
      ${punten.length ? `<h3>Te doen</h3><ul class="files-acts">${punten.join("")}</ul>` : `<p class="vg-goed">${icoon("goed")}<span>Alles is bij.</span></p>`}<ul class="files-acts">${ZO()}</ul>`;
  }
  /** De eerste vereniging, of nog een. */
  function begin() {
    const { mensen, groepen = [], ik } = st.alles, FUNCTIES = [["0", "Voorzitter"], ["1", "Secretaris"], ["2", "Penningmeester"], ["3", "Ledenadministratie"], ["4", "Bestuurslid"]];
    const wie = (nr) => `<div class="vg-twee">${keus(`wie${nr}`, "Wie", [["", nr ? "Nog niemand" : "Kies iemand"], ...mensen.map((m) => [m.id, esc(m.naam)])], nr ? "" : ik)}${keus(`functie${nr}`, "Functie", FUNCTIES, nr)}</div>`;
    ds.venster(`<h3>Vereniging toevoegen</h3><label>Naam<input name="naam" maxlength="80" required autocomplete="off" placeholder="Bijvoorbeeld Tennisclub De Bal"></label>
      <p class="muted">Wie zitten er in het bestuur? Zij krijgen een account in deze cloud nodig. Later wisselen kan altijd.</p>${[0, 1, 2].slice(0, Math.max(1, Math.min(3, mensen.length))).map(wie).join("")}
      <details class="fold" data-nofold><summary data-teken="personen">Een groep die er al is</summary>${keus("groep", "Groep", [["", "Maak een nieuwe groep"], ...groepen.map((g) => [g.id, esc(g.naam)])], "")}<p class="muted">Het bestuur is een groep in je cloud, met een eigen map en agenda. Heb je die al, kies hem dan hier.</p></details>`,
    async (f) => {
      const bestuur = [0, 1, 2].filter((i) => f[`wie${i}`]?.value).map((i) => ({ wie: Number(f[`wie${i}`].value), functie: Number(f[`functie${i}`].value) }));
      const r = await zet("", "POST", { naam: f.naam.value, bestuur, ...(f.groep.value ? { groep: Number(f.groep.value) } : {}) }); st.v = { id: r.id };
    }, { knop: "Toevoegen", daarna: async () => { if (location.hash !== "#deel/vereniging/") ga(""); await teken(); } });
  }
  return {
    html, doe: { begin, nakijken: () => ga("leden/nakijken"), jubileum: () => ga("leden/jubileum") },
    change(e) { if (e.target.name === "welke") { st.v = { id: Number(e.target.value) }; teken(); } },
  };
}
