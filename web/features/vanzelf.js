import { blokStand } from "/shared/binnen.js";
import { icoon } from "/shared/iconen.js";
import { oneOpen } from "./fold.js";
import { duur, lijst, wie } from "./herkomst.js";
import { melding } from "./melding.js";
import { bijStoring } from "./verloop.js";

/** Wat je cloud zelf doet en wat hij eerst vraagt (src/onderhoud), een blok op het scherm Bewaking en onderhoud. Losser zetten vraagt je wachtwoord. Alleen voor de eigenaar. */
const STAND = {
  regel: ["Regel het voor mij", "Alles wat veilig kan gaat vanzelf. Bij een ingreep krijg je bericht."],
  ingrepen: ["Vraag bij ingrepen", "Klein onderhoud gaat vanzelf. Een server vervangen of leegmaken vraagt je cloud eerst."],
  alles: ["Vraag alles", "Bijwerken, herstarten en vervangen gebeurt pas na jouw ja. Je reserve neemt het bij een storing wel gewoon over."],
};
const ACTIE = {
  bijwerken: ["Bijwerken", "Naar de nieuwste versie, op de tijden die jij kiest."],
  herstarten: ["Server opnieuw starten", "Als hij een tijd niet antwoordt. Er wordt niets gewist."],
  schoonmaken: ["Reserve een schone schijf geven", "Als hij een dag bijna vol is en zelf opruimen niet hielp."],
  vervangen: ["Kapotte server vervangen", "Als hij lang niet antwoordt. Er komt een nieuwe met al je gegevens."],
};
const WIJZE = { stil: "Vanzelf", bericht: "Vanzelf, met bericht", vraag: "Eerst vragen" };
/** Per handeling welke wachttijden erbij horen, met de keuzes (GRENZEN in src/onderhoud/grenzen.ts). */
const GRENZEN = { herstarten: ["meld", "herstart", "keren"], vervangen: ["vervang"] };
const GRENS = { meld: ["Jou bericht sturen na", [5, 15, 30], duur], herstart: ["Opnieuw starten na", [10, 30, 60], duur], keren: ["Hooguit per dag", [1, 3, 5], (n) => (n === 1 ? "1 keer" : `${n} keer`)], vervang: ["Vervangen na", [60, 360, 1440, 4320, 10080], duur] };
/** Een dag, ook als je cloud ooit met een kortere tijd is gemaakt: zo krijgt herstellen de kans. */
const VERVANG = 1440;
const NA = { 0: "Wachten op mijn antwoord", 4: "Na 4 uur toch doen", 24: "Na 1 dag toch doen", 72: "Na 3 dagen toch doen" };

function maak({ api, esc, section }, delen) {
  const root = section("vanzelf", "Wat je cloud zelf doet"), fold = {};
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "vanzelfDlg"; document.body.append(dialog);
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); });
  const moment = (ms) => new Date(ms).toLocaleString("nl-NL", { weekday: "long", hour: "2-digit", minute: "2-digit" });
  let d = null;

  const vraag = (v) => `<div class="noodhulp-vak" role="alert"><h3>${esc(v.titel)}</h3><p>${esc(v.tekst)}</p>${v.vanzelf ? `<p class="muted">Zonder antwoord gaat dit vanzelf door: ${esc(moment(v.vanzelf))}.</p>` : ""}
    <div class="row"><button type="button" data-antwoord="nee" data-id="${esc(v.id)}">Nee</button><button type="button" class="primary" data-antwoord="ja" data-id="${esc(v.id)}">Ja</button></div></div>`;
  /** De keuzes zoals herkomst.js ze noemt. */
  const nu = () => ({ "onderhoud.stand": d.stand, ...Object.fromEntries(d.acties.map((a) => [`onderhoud.${a.id}`, `${a.wijze} ${a.na}`])), ...Object.fromEntries(Object.entries(d.grenzen).map(([k, n]) => [`grens.${k}`, n])) });
  const standaard = () => ({ ...d.standaard, "grens.vervang": VERVANG });
  const zegt = (a) => (a.wijze === "vraag" && a.na ? `${WIJZE.vraag}. ${NA[a.na]}` : WIJZE[a.wijze]);
  function teken() {
    if (!d.cluster) { root.innerHTML = ""; return; } // één losse server: dan is dit blok er niet (menu.js)
    blokStand(root, d.vragen.length ? (d.vragen.length === 1 ? "1 vraag" : `${d.vragen.length} vragen`) : ""); dispatchEvent(new Event("onderhoud"));
    root.innerHTML = `<h2>Wat je cloud zelf doet</h2>${d.vragen.map(vraag).join("")}
      <form class="vanzelf-standen">${Object.entries(STAND).map(([k, [naam, uitleg]]) => `<label class="check"><input type="radio" name="stand" value="${k}" ${k === d.stand ? "checked" : ""}><span><b>${naam}</b><small class="muted" style="display:block">${uitleg}</small></span></label>`).join("")}</form>
      <details class="fold"><summary>Zelf kiezen per handeling</summary><ul class="meer-group">${d.acties.map((a) => `<li><button type="button" class="meer-row" data-actie="${a.id}"><span class="grow">${ACTIE[a.id][0]}<small>${zegt(a)}</small></span>${icoon("rechts", "chev")}</button></li>`).join("")}</ul></details>
      ${d.grenzen ? `<details class="fold"><summary>Zo gaat het bij een storing</summary>${bijStoring(d.grenzen, d.acties, d.reserve, d.overname)}</details>
      <details class="fold"><summary>Wie koos wat</summary>${lijst(esc, d.herkomst, nu(), standaard())}<button type="button" class="ghost" data-standaard>Alles naar standaard</button></details>` : ""}
      <details class="fold"><summary>Wat altijd vast staat</summary><p>Back-ups maken en testen gaat altijd vanzelf.</p><p>De laatste goede kopie van je gegevens wordt nooit gewist.</p><p>Voorgoed wissen, extra kosten en de firewall openzetten doet je cloud nooit uit zichzelf.</p><p>Wat hij deed, staat bij Wat er gebeurde.</p></details>
      ${d.github ? `<details class="fold"><summary>Onderhoud vanuit GitHub</summary><p>${esc(d.github.repo)} mag kijken hoe je cloud ervoor staat en om onderhoud vragen. Dat gaat met een pasje dat een paar minuten geldig is. Bij je mail, foto's en bestanden kan het niet.</p>
        <p class="muted">${d.github.laatst ? `Laatst gebruikt: ${esc(moment(d.github.laatst.at))}` : "Nog niet gebruikt"}</p><button type="button" class="ghost danger" data-github>Uitzetten</button></details>` : ""}`;
    oneOpen([...root.querySelectorAll(":scope > details.fold")], fold);
  }

  /** Eerst zonder wachtwoord: strenger mag zo. Vraagt je cloud erom, dan komt het venster. */
  async function stuur(body) {
    try { d = await api("/api/onderhoud", { method: "POST", body }); dialog.close(); teken(); melding("Opgeslagen."); } catch (err) {
      if (err.status !== 403) throw err;
      const venster = dialog.open && dialog.querySelector("[name=password]");
      if (venster) { dialog.querySelector(".error").textContent = err.message; return; }
      wachtwoord(body);
    }
  }
  function toon(html, bij) {
    dialog.innerHTML = `<form>${html}<p class="error" role="alert"></p><div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Annuleren</button><button class="primary">Opslaan</button></div></form>`;
    dialog.querySelector("form").onsubmit = async (e) => { e.preventDefault(); const k = e.submitter; if (k) k.disabled = true; try { await bij(e.target.elements); } catch (err) { dialog.querySelector(".error").textContent = err.message; } finally { if (k) k.disabled = false; } };
    if (!dialog.open) dialog.showModal();
  }
  const wachtwoord = (body) => toon(`<h3>Je wachtwoord</h3><p>Hierna mag je cloud meer doen zonder het eerst te vragen.</p><label>Wachtwoord<input name="password" type="password" required maxlength="1024" autocomplete="current-password"></label>
    <label>Tweede inlogcode (als je die gebruikt)<input name="code" maxlength="100" autocomplete="one-time-code"></label>`, (f) => stuur({ ...body, password: f.password.value, code: f.code.value }));
  function kies(a) {
    const opties = (o, nu) => Object.entries(o).map(([k, naam]) => `<option value="${k}" ${k === String(nu) ? "selected" : ""}>${naam}</option>`).join("");
    const velden = d.grenzen ? GRENZEN[a.id] ?? [] : [], anders = (k) => String(nu()[k]) !== String(standaard()[k]);
    const grens = (k) => { const [naam, keuzes, zeg] = GRENS[k], n = d.grenzen[k]; return `<label>${naam}<select name="${k}">${[...new Set([...keuzes, n])].sort((x, y) => x - y).map((x) => `<option value="${x}" ${x === n ? "selected" : ""}>${zeg(x)}</option>`).join("")}</select></label>`; };
    toon(`<h3>${ACTIE[a.id][0]}</h3><p>${ACTIE[a.id][1]}</p>${d.grenzen ? `<p class="muted">${esc(wie(d.herkomst, `onderhoud.${a.id}`, anders(`onderhoud.${a.id}`)))} ${esc(d.herkomst?.wie?.[`onderhoud.${a.id}`]?.reden ?? "")}</p>` : ""}<label>Hoe wil je het?<select name="wijze">${opties(WIJZE, a.wijze)}</select></label><label data-na>Als je niet reageert<select name="na">${opties(NA, a.na)}</select></label>${velden.map(grens).join("")}`,
      (f) => { const g = Object.fromEntries(velden.filter((k) => Number(f[k].value) !== d.grenzen[k]).map((k) => [k, Number(f[k].value)])); return stuur({ ...(Object.keys(g).length ? { grenzen: g } : {}), actie: a.id, wijze: f.wijze.value, ...(f.wijze.value === "vraag" ? { na: Number(f.na.value) } : {}) }); });
    if (a.id === "bijwerken") { const knop = document.createElement("button"); knop.type = "button"; knop.className = "ghost"; knop.textContent = "Wanneer bijwerken"; knop.onclick = () => { dialog.close(); delen.bijwerktijd.open(); }; dialog.querySelector(".error").before(knop); }
    const w = dialog.querySelector("[name=wijze]"), bij = () => { dialog.querySelector("[data-na]").hidden = w.value !== "vraag"; };
    w.onchange = bij; bij();
  }
  dialog.addEventListener("close", () => { const r = d && root.querySelector(`[name=stand][value="${d.stand}"]`); if (r) r.checked = true; }); // geannuleerd: weer zoals het was

  root.addEventListener("change", (e) => { if (e.target.name === "stand") stuur({ stand: e.target.value }).catch((err) => { melding(err.message); teken(); }); });
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-antwoord], [data-actie], [data-github], [data-standaard]"); if (!b) return;
    if (b.dataset.actie) return kies(d.acties.find((a) => a.id === b.dataset.actie));
    if ("github" in b.dataset && !confirm("GitHub kan je cloud dan niet meer bekijken en niet meer om onderhoud vragen. Doorgaan?")) return;
    if ("standaard" in b.dataset && !confirm("Alles bij Wat je cloud zelf doet terug naar de standaard?")) return;
    b.disabled = true;
    try {
      if ("standaard" in b.dataset) { await stuur({ stand: d.uitProfiel, grenzen: { meld: 5, herstart: 10, keren: 3, vervang: VERVANG } }); b.disabled = false; return; }
      if ("github" in b.dataset) return await stuur({ github: null });
      const ja = b.dataset.antwoord === "ja";
      d = await api("/api/onderhoud/antwoord", { method: "POST", body: { id: b.dataset.id, ja } }); teken(); melding(ja ? "Je cloud gaat het doen." : "Je cloud doet het niet.");
    } catch (err) { melding(err.message); await laad(); }
  });
  async function laad() {
    try { d = await api("/api/onderhoud"); teken(); } catch (err) { root.innerHTML = `<h2>Wat je cloud zelf doet</h2><p class="error" role="alert">${esc(err.message)}</p>`; }
  }
  return { show: laad, vragen: () => d?.vragen ?? [] };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "vanzelf") return d.show(); } };
