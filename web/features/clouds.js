import { icoon } from "/shared/iconen.js";
import { AANBIEDERS, koppelSoev, merkKnop, vlag, zetZelf, zoekWoorden } from "/shared/soevereiniteit.js";
import { behoudZoekveld, zoekLijst } from "/shared/zoeklijst.js";
import { STAPPEN, STAPPEN_ZELF } from "/shared/cloudstappen.js";
import { createAanpassen } from "./aanbiederaanpassen.js";
import { foldSections } from "./fold.js";
import { melding } from "./melding.js";
import { allesBij } from "/shared/onderdeellink.js";

const ROL = { hoofd: ["Hoofdcloud", "Hoofdcloud in {0}"], reserve: ["Reserve", "Reserve in {0}"], getuige: ["Scheidsrechter", "Scheidsrechter in {0}"], opslag: ["Opslag", "Opslag in {0}"], "back-up": ["Back-up", "Back-up in {0}"], adres: ["Adres (DNS)", "Adres (DNS)"] };
const STAND = { gebruikt: ["In gebruik", "goed"], klaar: ["Klaar", "goed"], kapot: ["Sleutel werkt niet", "slecht"], niet: ["Niet ingesteld", "onbekend"] };
const TEKEN = { true: ["ok", "✓"], false: ["fail", "✕"], null: ["warn", "?"] };
/** De keuze bij Profiel, Aanbieders. */
const GRENS = { niet: "Je koos bij Profiel om deze aanbieder niet te gebruiken.", servers: "Je koos bij Profiel om deze aanbieder alleen voor servers te gebruiken.", opslag: "Je koos bij Profiel om deze aanbieder alleen voor opslag te gebruiken." };
const WAT = { servers: "Servers", opslag: "Opslag", adres: "Adres (DNS)" };

/** Aanbieders: welke aanbieders je gebruikt en waarvoor, en hoe je er een instelt. De sleutel zelf komt nooit terug van de server. */
export function createClouds({ api, esc, section, me, houdBij }) {
  const root = section("clouds", "Aanbieders"), fold = { open: "In gebruik" }, zoek = {};
  let clouds = [], actief = false, wijzigen = false, gb = 0, controles = {}, maken = null;
  const vensters = createAanpassen({ api, esc, klaar: () => laad() }), openId = (id) => { const c = clouds.find((x) => x.id === id); if (c) open(c); };
  koppelSoev(root);

  const rol = (r) => (r.plek ? ROL[r.soort][1].replace("{0}", r.plek) : ROL[r.soort][0]);
  const mis = (c) => (controles[c.id]?.controles ?? []).some((x) => x.id === "login" && x.ok === false);
  const stand = (c) => (mis(c) ? "kapot" : c.rollen.length ? "gebruikt" : c.sleutel ? "klaar" : "niet");
  const merk = (c) => { const [tekst, toon] = STAND[stand(c)]; return `<span class="sv-merk ${toon}">${tekst}</span>`; };
  const kan = (c) => [c.kanServers && "Servers", c.opslag && "Opslag", c.adres && "Adres (DNS)"].filter(Boolean);
  const rij = (c) => `<li data-zoek="${esc([zoekWoorden(c.id), ...kan(c), ...c.servers, ...c.opslagPlekken.map((p) => p.naam)].join(" "))}"><button type="button" data-cloud="${esc(c.id)}"><span class="sv-naam"><b>${vlag(AANBIEDERS[c.id]?.bedrijf.land)} ${esc(c.naam)}</b><small>${esc((c.rollen.length ? c.rollen.map(rol) : kan(c)).join(", "))}</small></span>${merk(c)}</button></li>`;

  /** Opslag die je cloud nu ergens maakt, of wat er daarbij misging (src/cluster/opslagbezig.ts). */
  function bezig() {
    const c = maken && clouds.find((x) => x.id === maken.aanbieder), plek = c?.opslagMaken?.plekken.find((p) => p.id === maken.plek)?.naam;
    if (!c) return "";
    return maken.fout ? `<div data-nofold><p class="error" role="alert"><b>${esc(c.naam)}: de opslag maken lukte niet.</b><br>${esc(maken.fout)}</p><div class="row wrap"><button type="button" class="ghost" data-nogeens>${icoon("ververs")}Opnieuw proberen</button><button type="button" class="ghost" data-probleem>Probleem kopiëren</button><button type="button" class="ghost" data-vergeet>Verbergen</button></div></div>`
      : `<p class="note" data-nofold role="status">Je cloud maakt opslag bij ${esc(c.naam)}${plek ? ` in ${esc(plek)}` : ""}. ${c.opslagMaken?.traag ? "Dat kan een halfuur duren." : "Dat duurt meestal een paar minuten."} Je kunt dit scherm gewoon sluiten.</p>`;
  }

  const teken = () => behoudZoekveld(root, tekenNu);
  function tekenNu() {
    const groep = (kop, lijst, leeg) => (lijst.length || leeg ? `<h3 data-state="${lijst.length}">${kop}</h3>${lijst.length ? `<ul class="sv-lijst" data-groep="${kop}">${lijst.map(rij).join("")}</ul>` : `<p class="muted">${leeg}</p>`}` : "");
    const gebruikt = clouds.filter((c) => c.rollen.length), klaar = clouds.filter((c) => !c.rollen.length && c.sleutel), rest = clouds.filter((c) => !c.rollen.length && !c.sleutel);
    root.innerHTML = `<h2>Aanbieders</h2>
      ${bezig()}
      ${groep("In gebruik", gebruikt, "Deze cloud draait niet bij een aanbieder die we kennen.")}
      ${groep("Klaar om te gebruiken", klaar)}
      ${groep("Nog niet ingesteld", rest.filter((c) => c.kanServers || c.opslag))}
      ${groep("Alleen voor je adres", rest.filter((c) => !c.kanServers && !c.opslag))}
      ${wijzigen ? `<p data-nofold><button type="button" class="ghost" data-toevoegen>${icoon("plus")}Aanbieder toevoegen</button></p>` : ""}
      <p class="muted" data-nofold>Een sleutel die je ergens anders bewaart, zoals in GitHub, ziet je cloud niet.</p>
      <p data-nofold>${actief ? `<a href="#nodes">Servers</a> · <a href="#instellingen/profiel">Profiel</a> · ` : ""}<a href="#instellingen/kosten">Kosten</a> · <a href="#instellingen/beoordeling">Beoordeling</a></p>`;
    // Bijna alles staat bij wat je nog niet gebruikt; de andere groepen blijven kort.
    root.querySelectorAll("ul[data-groep]").forEach((l) => zoekLijst(l, { onthoud: (zoek[l.dataset.groep] ??= {}) }));
    foldSections(root, fold);
    root.querySelectorAll("[data-cloud]").forEach((b) => { b.onclick = () => openId(b.dataset.cloud); });
    const erbij = root.querySelector("[data-toevoegen]"); if (erbij) erbij.onclick = () => vensters.toevoegen(openId);
    const weer = root.querySelector("[data-nogeens]"); if (weer) weer.onclick = () => { const c = clouds.find((x) => x.id === maken.aanbieder); vensters.opslagKoppelen(c, gb, { werk: maken.doel === "werk" }); };
    const weg = root.querySelector("[data-vergeet]"); if (weg) weg.onclick = async () => { weg.disabled = true; try { await api("/api/security/opslag-maken", { method: "DELETE" }); await laad(); } catch (e) { melding(e.message); weg.disabled = false; } };
  }

  const regels = (id) => (controles[id]?.controles ?? []).map((x) => { const [soort, teken] = TEKEN[x.ok]; return `<li class="${soort}"><span class="glyph" aria-hidden="true">${teken}</span><span class="title">${esc(WAT[x.wat])}: ${esc(x.label)}</span>${x.detail ? `<span class="detail">${esc(x.detail)}</span>` : ""}</li>`; }).join("");
  const veld = (f) => {
    const vast = `name="${esc(f.key)}" ${f.optioneel ? "" : "required"} placeholder="${f.voorbeeld ? `Bijv. ${esc(f.voorbeeld)}` : ""}" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="10000"`;
    return `<label>${esc(f.label)}${f.voorbeeld?.startsWith("{") ? `<textarea ${vast} rows="4"></textarea>` : `<input ${vast} type="${f.geheim ? "password" : "text"}">`}${f.help ? `<small>${esc(f.help)}</small>` : ""}</label>`;
  };

  /** Alles over één aanbieder: waarvoor je hem gebruikt, of de sleutel werkt, en de stappen om hem in te stellen. */
  function open(c) {
    const d = document.createElement("dialog"); d.className = "dlg files-dlg clouds-dlg"; document.body.append(d); d.onclose = () => d.remove(); koppelSoev(d);
    const invullen = actief && c.velden.length && !c.beheerd, stappen = c.zelf ? STAPPEN_ZELF[c.zelf.inloggen] ?? [] : STAPPEN[c.id] ?? [], instellen = !c.beheerd && (!c.zelf || c.velden.length > 0);
    const koppelen = wijzigen && c.opslagPlekken.length > 0 && !["niet", "servers"].includes(c.keuze);
    const uitleg = c.zelf && wijzigen && ((c.sleutel && !c.servers.length) || (c.opslag && !c.kanServers && !c.opslagPlekken.length)) ? "Vul bij Aanpassen nog in welke locaties er zijn."
      : c.beheerd ? "De sleutel van deze cloud is van je aanbieder. Je hoeft hier niets in te stellen."
      : mis(c) ? "Je cloud kan met deze sleutel niet meer inloggen. Vul een nieuwe in."
      : c.sleutel && !c.rollen.length ? "Je cloud heeft een werkende sleutel. Er is nog niets aangezet, dus dit kost nog niets."
      : c.rollen.length && !c.sleutel && c.velden.length ? "Je cloud draait hier, maar heeft geen sleutel om er zelf servers te maken of weg te halen. Dat hoeft ook niet." : "";
    const verbruik = (controles[c.id]?.controles ?? []).find((x) => x.id === "verbruik-mag-niet");
    const hier = wijzigen ? c.opslagen : [];
    d.innerHTML = `<h3>${esc(c.naam)}</h3><p>${merk(c)} ${merkKnop(c.id)}</p>
      ${c.rollen.length ? `<p><b>Je gebruikt dit voor</b><br>${esc(c.rollen.map(rol).join(", "))}</p>` : ""}${c.rollen.length || c.sleutel ? `<p><a href="${esc(allesBij(c.id))}">Alles wat hier staat</a></p>` : ""}
      <p><b>Wat kan hier</b><br>${esc(kan(c).join(", "))}${c.servers.length ? `<br><small>${esc(c.servers.join(", "))}</small>` : ""}</p>
      ${uitleg ? `<p class="muted">${uitleg}</p>` : ""}
      ${verbruik ? `<p class="note">${esc(verbruik.detail)} Tot dan rekent je cloud het zelf uit.</p>` : ""}
      ${GRENS[c.keuze] ? `<p class="note">${GRENS[c.keuze]} <a href="#instellingen/profiel">Aanpassen</a></p>` : ""}
      ${c.geenNieuweData ? `<p class="note">${esc(c.geenNieuweData)}</p>` : ""}${c.geenNieuwePlek ? `<p class="note">${esc(c.geenNieuwePlek)}</p>` : ""}
      ${wijzigen ? `<div class="row wrap"><button type="button" class="ghost" data-aanpassen>${icoon("instellingen")}Aanpassen</button>${koppelen ? `<button type="button" class="ghost" data-opslag>${icoon("opslag")}Opslag koppelen</button>` : ""}</div>` : ""}
      ${hier.length ? `<ul class="sv-lijst">${hier.map((s) => `<li><div><span class="sv-naam"><b>${s.doel === "replica" ? "Werkopslag" : "Back-up"} ${esc(s.plek ? `in ${s.plek}` : s.naam)}</b><small>${!s.bij ? "Wordt nog gevuld" : s.uitApp ? "Gekoppeld in de app" : "Buiten de app gekoppeld"}</small></span><button type="button" class="ghost" data-los="${esc(s.naam)}">Loskoppelen</button></div></li>`).join("")}</ul>` : ""}
      <div data-controle></div>
      ${!instellen ? "" : `<details class="fold" ${c.sleutel || c.rollen.length ? "" : "open"}><summary>${c.sleutel ? "Nieuwe sleutel invullen" : "Zo stel je dit in"}</summary>
        <ol class="clouds-stappen">${stappen.map((s) => `<li>${esc(s.tekst)}${s.url ? `<br><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.naam)}</a>` : ""}</li>`).join("")}<li>${invullen ? "Vul hieronder de sleutel in. Je cloud bewaart hem en laat hem nooit meer zien." : c.velden.length ? "Vul de sleutel in bij Beheer, als je daar een cloud maakt." : c.opslag && !c.adres ? (koppelen ? "Tik hierboven op Opslag koppelen en vul de sleutels in." : "Koppel de opslag bij Beheer.") : "Koppel je adres bij Beheer."}</li></ol>
        ${invullen ? `<form class="form">${c.velden.map(veld).join("")}<label>Je wachtwoord van deze cloud<input name="wachtwoord" type="password" required autocomplete="current-password"></label><label>Tweede inlogcode, als je die gebruikt<input name="code" inputmode="numeric" autocomplete="one-time-code"></label><p class="error" role="alert"></p><button class="primary">Controleren en bewaren</button></form>` : ""}</details>`}
      <div class="row">${actief && c.sleutel && !c.rollen.length && !c.beheerd ? `<button type="button" class="ghost danger" data-weg>Sleutel weghalen</button>` : ""}<span class="grow"></span><button type="button" class="ghost" data-dicht>Sluiten</button></div>`;
    d.querySelector("[data-dicht]").onclick = () => d.close();
    d.querySelectorAll("a[href^='#']").forEach((a) => { a.onclick = () => d.close(); });

    const op = (sel, doe) => { const b = d.querySelector(sel); if (b) b.onclick = () => { d.close(); doe(); }; };
    op("[data-aanpassen]", () => vensters.aanpassen(c)); op("[data-opslag]", () => vensters.opslagKoppelen(c, gb));
    d.querySelectorAll("[data-los]").forEach((b) => { b.onclick = async () => {
      if (!confirm("Deze opslag niet meer gebruiken? Dat kan alleen als alles ook ergens anders staat. Wat er staat blijft bij de aanbieder staan en kost geld, tot je het daar zelf weghaalt.")) return;
      b.disabled = true;
      try { await api(`/api/security/clouds/${c.id}/opslag/${encodeURIComponent(b.dataset.los)}`, { method: "DELETE" }); d.close(); melding("De opslag is losgekoppeld."); await laad(); } catch (x) { melding(x.message); b.disabled = false; }
    }; });

    const doos = d.querySelector("[data-controle]");
    const toon = () => { doos.innerHTML = regels(c.id) ? `<details class="fold" ${mis(c) ? "open" : ""}><summary>Controle van je sleutels</summary><ul class="checks">${regels(c.id)}</ul><button type="button" class="ghost" data-opnieuw>${icoon("ververs")}Opnieuw controleren</button></details>` : ""; const b = doos.querySelector("[data-opnieuw]"); if (b) b.onclick = async () => { b.disabled = true; try { await kijk(c, true); } catch (e) { melding(e.message); } toon(); teken(); }; };
    toon();

    const form = d.querySelector("form");
    if (form) form.onsubmit = async (e) => {
      e.preventDefault();
      const knop = form.querySelector("button.primary"), err = form.querySelector(".error"), f = form.elements;
      knop.disabled = true; knop.textContent = "Bezig met controleren…"; err.textContent = "";
      try {
        const r = await api(`/api/security/clouds/${c.id}`, { method: "PUT", body: { velden: Object.fromEntries(c.velden.map((v) => [v.key, f[v.key].value])), password: f.wachtwoord.value, code: f.code.value } });
        d.close(); melding(r.magVerbruik === false ? "De sleutel is bewaard. Je verbruik lezen mag hij nog niet." : "De sleutel werkt en is bewaard."); await laad();
        // Nog iets te doen: dan gaat het venster weer open, met wat er moet gebeuren.
        if ((c.zelf && !c.servers.length) || r.magVerbruik === false) openId(c.id);
      } catch (x) { err.textContent = x.message; } finally { knop.disabled = false; knop.textContent = "Controleren en bewaren"; }
    };
    const weg = d.querySelector("[data-weg]");
    if (weg) weg.onclick = async () => {
      if (!confirm("De sleutel uit je cloud halen? Je account bij de aanbieder blijft bestaan. Trek de sleutel daar ook in.")) return;
      try { await api(`/api/security/clouds/${c.id}`, { method: "DELETE" }); d.close(); melding("De sleutel is weggehaald."); await laad(); } catch (x) { melding(x.message); }
    };
    d.showModal();
  }

  async function kijk(c, vers = false) { controles[c.id] = await api(`/api/cluster/clouds/${c.id}/controle`, { method: "POST", body: { vers } }); }

  async function laad() {
    const r = await api("/api/cluster/clouds");
    clouds = r.clouds; maken = r.maken; actief = r.enabled; wijzigen = r.wijzigen; gb = r.gb; zetZelf(r.eigen); teken();
    // Daarna pas kijken of de sleutels nog werken: dat gaat langs elke aanbieder en kan even duren.
    await Promise.all(clouds.filter((c) => actief && (c.sleutel || c.rollen.length)).map((c) => kijk(c).then(teken, () => {})));
  }
  async function render() {
    if (!me()?.owner) { root.innerHTML = `<h2>Aanbieders</h2><p class="muted">Dit ziet alleen de eigenaar van deze cloud.</p>`; return; }
    if (!clouds.length) root.innerHTML = `<h2>Aanbieders</h2><p class="muted">Ophalen…</p>`;
    try { await laad(); } catch (e) { root.innerHTML = `<h2>Aanbieders</h2><p class="error" role="alert">${esc(e.message)}</p>`; }
  }
  // Alleen als er iets loopt: het hele scherm steeds opnieuw ophalen hoeft niet.
  houdBij("clouds", async (knop) => {
    if (!me()?.owner || (!knop && (!maken || maken.fout))) return false;
    if (knop) { await laad(); return !!maken && !maken.fout; }
    const nu = (await api("/api/cluster/clouds")).maken;
    if (nu && !nu.fout) return true;
    if (!nu) melding("De nieuwe opslag is gekoppeld. Je cloud zet er nu alles neer.");
    await laad(); return false;
  });
  return { show: (naam) => (naam === "clouds" ? render() : undefined) };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createClouds, instellingen: (d, naam) => d.show(naam) };
