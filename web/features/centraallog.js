import { icoon } from "/shared/iconen.js";
import { kopieer, wanneer } from "/shared/probleem.js";
import { schoon } from "/shared/schoon.js";
import { tijd } from "/shared/weergave.js";
import { foldSections } from "./fold.js";
import { melding } from "./melding.js";

/** Centraal logboek (src/centraallog): wat al je servers, de achtergrondtaken en de app op je telefoon meldden, op volgorde van tijd. Alleen voor de eigenaar. */
const PER_PAGINA = 7, KOPIE = 200, STIL = 5 * 60_000;
const WELKE = { alles: "Alles", mis: "Alleen wat misging", cloud: "Servers en back-ups", taak: "Taken op de achtergrond", app: "App op je telefoon", techniek: "Techniek" };
const NIVEAU = { error: "Fout", warn: "Let op", info: "Gewoon" };
const nf = (n) => Number(n).toLocaleString("nl-NL");
const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", ...(new Date(ms).getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
const moment = (ms) => (new Date(ms).toDateString() === new Date().toDateString() ? `vandaag om ${tijd(ms)}` : `${dag(ms)} om ${tijd(ms)}`);

function maak({ api, esc, section, houdBij }) {
  const root = section("centraallog", "Centraal logboek"), $ = (w) => root.querySelector(w), keuze = { welke: "alles", server: "", zoek: "" };
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "centraallogDlg"; document.body.append(dialog);
  let d = null, regels = [], toon = PER_PAGINA, beurt = 0, straks = 0;
  const plek = (r) => r.waar ?? "Je cloud";
  const vraag = (extra) => `/api/centraallog?${new URLSearchParams(Object.entries({ ...keuze, ...extra }).filter(([, v]) => v !== "" && v !== undefined))}`;

  // Het zoekveld en de keuzes blijven staan terwijl de lijst ververst; daarom wordt dit maar één keer getekend.
  root.innerHTML = `<h2>Centraal logboek</h2><div data-logvak="stand"><p class="muted">Bezig met laden…</p></div>
    <div class="log-keuze"><select data-logvak="welke" aria-label="Wat je ziet">${Object.entries(WELKE).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select>
      <select data-logvak="server" aria-label="Welke server" hidden></select><input type="search" data-logvak="zoek" maxlength="100" placeholder="Bijv. back-up" aria-label="Zoeken in het logboek"></div>
    <div data-logvak="lijst"></div>
    <h3>Hoe dit werkt</h3><div data-logvak="uitleg"></div>`;
  const vak = { stand: $('[data-logvak="stand"]'), lijst: $('[data-logvak="lijst"]'), uitleg: $('[data-logvak="uitleg"]'), server: $('[data-logvak="server"]') };
  foldSections(root);

  const rij = (r) => `<li><button type="button" class="meer-row log-rij ${r.niveau}" data-logregel="${esc(r.id)}"><i ${r.niveau === "info" ? `aria-hidden="true"` : `role="img" aria-label="${NIVEAU[r.niveau]}"`}></i><span class="grow"><span class="log-tekst">${esc(r.tekst)}</span><small>${esc(moment(r.tot))} · ${esc(plek(r))}${r.keer > 1 ? ` · ${nf(r.keer)} keer` : ""}</small></span></button></li>`;
  function stand() {
    const { fout, let: op } = d.mis, n = fout + op;
    if (!n) return `<div class="meer-status ok"><i></i><span class="grow"><b>Er ging niets mis</b><small>In de laatste 24 uur</small></span></div>`;
    return `<button type="button" class="meer-status ${fout ? "fail" : "warn"}" data-mis><i></i><span class="grow"><b>${n === 1 ? "1 ding om naar te kijken" : `${nf(n)} dingen om naar te kijken`}</b><small>In de laatste 24 uur</small></span>${icoon("rechts", "chev")}</button>`;
  }
  /** Van een server die niets meer doorgeeft, zie je wat hij het laatst liet weten. */
  function stil() {
    const s = d.servers.find((x) => x.id === keuze.server);
    return s && (!s.gehoord || Date.now() - s.gehoord > STIL) ? `<p class="muted">Deze server geeft nu niets door. De laatste regel is van ${esc(moment(s.laatst))}.</p>` : "";
  }
  function leeg() {
    if (keuze.zoek) return "Niets gevonden.";
    return keuze.welke === "mis" ? "Er ging niets mis." : "Er staat nog niets in het logboek.";
  }
  function teken() {
    vak.stand.innerHTML = stand();
    const l = regels.slice(0, toon), meer = regels.length > toon || d.meer;
    vak.lijst.innerHTML = `${stil()}${l.length ? `<ul class="meer-group">${l.map(rij).join("")}</ul>` : `<p>${leeg()}</p>`}
      ${l.length ? `<div class="row-actions">${meer ? `<button type="button" class="ghost" data-meer>Meer laten zien</button>` : ""}<button type="button" class="ghost" data-kopie>Kopiëren</button></div>` : ""}`;
    vak.server.hidden = d.servers.length < 2;
    vak.server.innerHTML = `<option value="">Alle servers</option>${d.servers.map((s) => `<option value="${esc(s.id)}">${esc(s.naam)}</option>`).join("")}`; vak.server.value = keuze.server;
    vak.uitleg.innerHTML = `<p>Hier staat wat je servers, de taken op de achtergrond en de app op je telefoon melden. ${d.cluster ? "De servers geven het elke minuut aan elkaar door. Valt er een uit, dan lees je hier nog wat hij het laatst liet weten." : ""}</p>
      <ul><li>Alles blijft in je eigen cloud. Wachtwoorden, sleutels en mailadressen worden eruit gehaald.</li>
      <li>Een regel blijft ${nf(d.bewaarDagen)} dagen staan. Dat kies je bij <a href="#instellingen/afspraken">Regels</a>.</li>
      <li>${d.meelezen ? "Vraag je Claude om hulp, dan kan die via het onderhoud meelezen. Dat gaat versleuteld." : "Claude kan niet meelezen."} Ook dat kies je bij Regels.</li>
      <li>Techniek is voor wie het precies wil weten. In de lijst met alles staan daarvan alleen de waarschuwingen en fouten.</li>
      <li>Wie wat deed, staat in het <a href="#instellingen/logboek">logboek van de cloud</a>.</li></ul>`;
  }
  const mis = (err) => { if (!d) vak.stand.innerHTML = ""; vak.lijst.innerHTML = `<p class="error" role="alert">${esc(err.message)}</p>`; };

  /** Het begin van de lijst; wat je al verder terug had opgevraagd blijft staan. `anders`: een andere keuze, dus opnieuw beginnen. */
  async function haal(anders) {
    const nr = ++beurt, n = await api(vraag({ aantal: 30 })); if (nr !== beurt) return false;
    const oudste = n.regels.at(-1)?.tot ?? 0, er = new Set(n.regels.map((r) => r.id)), verder = anders || !n.meer ? [] : regels.filter((r) => r.tot < oudste && !er.has(r.id));
    d = { ...n, meer: verder.length ? d.meer : n.meer }; regels = n.regels.concat(verder);
    return true;
  }
  async function kies() { toon = PER_PAGINA; try { if (await haal(true)) teken(); } catch (err) { mis(err); } }
  async function meer() {
    if (regels.length < toon + PER_PAGINA && d.meer) { const n = await api(vraag({ voor: regels.at(-1).tot })); d.meer = n.meer; regels = regels.concat(n.regels); }
    toon += PER_PAGINA; teken();
  }

  // ───────── Eén regel, en kopiëren ─────────
  const alsTekst = (r) => `${wanneer(r.at)} ${NIVEAU[r.niveau].toUpperCase()} [${WELKE[r.soort]}] ${plek(r)}: ${r.detail ?? r.tekst}${r.keer > 1 ? `\n  ${r.keer} keer, voor het laatst ${wanneer(r.tot)}` : ""}`;
  async function kopie(lijst) {
    const tekst = schoon([`Centraal logboek van Eigen Cloud, ${wanneer(Date.now())}`, ...lijst.map(alsTekst)].join("\n"), 100_000);
    melding(await kopieer(tekst, window.EigenPhone) ? "Gekopieerd. Je kunt het nu ergens plakken." : "Kopiëren lukte niet.");
  }
  function open(id) {
    const r = regels.find((x) => x.id === id); if (!r) return;
    const wanneerRegel = r.keer > 1 ? `${nf(r.keer)} keer. Voor het eerst ${moment(r.at)}, voor het laatst ${moment(r.tot)}.` : `${moment(r.at)[0].toUpperCase()}${moment(r.at).slice(1)}.`;
    dialog.innerHTML = `<h3>${r.niveau === "error" ? "Er ging iets mis" : r.niveau === "warn" ? "Let op" : "Uit het logboek"}</h3><p class="muted">${esc(wanneerRegel)}</p><p class="log-heel">${esc(r.tekst)}</p>
      <p class="muted">${esc(WELKE[r.soort])} · ${esc(plek(r))}</p>${r.detail ? `<pre class="fout-tekst" tabindex="0">${esc(r.detail)}</pre>` : ""}
      <div class="row"><button type="button" class="ghost" data-kopie>Kopiëren</button><span class="grow"></span><button type="button" class="ghost" data-close>Sluiten</button></div>`;
    dialog.querySelector("[data-kopie]").onclick = () => kopie([r]);
    dialog.showModal();
  }
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); });

  root.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.dataset.logregel) return open(b.dataset.logregel);
    if ("mis" in b.dataset) { keuze.welke = $('[data-logvak="welke"]').value = "mis"; keuze.zoek = $('[data-logvak="zoek"]').value = ""; keuze.server = ""; return kies(); }
    if ("meer" in b.dataset) { b.disabled = true; try { await meer(); } catch (err) { mis(err); } }
    if ("kopie" in b.dataset) { b.disabled = true; try { await kopie((await api(vraag({ aantal: KOPIE }))).regels); } catch (err) { melding(err.message); } finally { b.disabled = false; } }
  });
  root.addEventListener("change", (e) => { for (const w of ["welke", "server"]) if (e.target.dataset.logvak === w) { keuze[w] = e.target.value; void kies(); } });
  $('[data-logvak="zoek"]').addEventListener("input", (e) => { clearTimeout(straks); straks = setTimeout(() => { keuze.zoek = e.target.value.trim(); void kies(); }, 300); });

  houdBij("centraallog", async (knop) => { const was = JSON.stringify([d, regels]); if (await haal() && (knop || JSON.stringify([d, regels]) !== was)) teken(); return false; });
  return { show: kies };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "centraallog") d.show(); } };
