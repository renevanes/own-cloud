/**
 * Is de versie die je servers draaien echt van Eigen Cloud (src/cluster/uitgave.ts)? Eén regel bij Software, met een venster dat laat zien wie het
 * nakeek en hoe. Hield je cloud een versie tegen, dan staat hier waarom, en wat je kunt doen.
 */
import { icoon } from "/shared/iconen.js";
import { melding } from "./melding.js";

const BRON = "https://github.com/renevanes/own-cloud/commit/";

/** Van hoeveel servers we zeker weten dat hun versie echt is. */
export function stand(c) {
  const v = c.update?.nodes ?? {}, servers = (c.nodes ?? []).filter((n) => v[n.id]).map((n) => ({ naam: n.place || n.id, versie: v[n.id].version, echt: v[n.id].echt ?? null }));
  return { servers, zeker: servers.filter((s) => s.echt && s.echt.door !== "toch").length, toch: servers.some((s) => s.echt?.door === "toch") };
}

function maak({ api, esc }) {
  const moment = (ms) => new Date(ms).toLocaleString("nl-NL", { day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });
  const dialog = document.createElement("dialog"); dialog.className = "dlg"; dialog.id = "echtDlg"; document.body.append(dialog);
  dialog.addEventListener("click", (e) => { if (e.target === dialog || e.target.closest("[data-close]")) dialog.close(); });
  let nu = null, getekend = null, herlaad = () => {};

  const regel = (u, s) => u.echt.eigen ? ["Eigen bouw", "Deze software komt niet van ons, dus we kunnen hem niet nakijken"]
    : s.toch ? ["Door jou toegelaten", "Deze versie had geen geldig echtheidskenmerk"]
    : s.zeker && s.zeker === s.servers.length ? ["Deze versie is echt", s.servers.length === 1 ? "Je server ging dat zelf na" : "Al je servers zijn nagekeken"]
    : s.zeker ? ["Deze versie is echt", `Dat staat vast bij ${s.zeker} van de ${s.servers.length} servers`]
    : ["Nog niet nagekeken", "Dat gebeurt vanzelf bij de volgende versie"];
  /** Bij één server: hoe zeker is het, en sinds wanneer? */
  const bij = (e) => !e ? "Nog niet nagekeken" : e.door === "toch" ? `Door jou toegelaten, ${moment(e.at)}` : e.zelf ? `Zelf nagekeken, ${moment(e.at)}` : "Begonnen met een versie die je cloud had nagekeken";

  function open() {
    const { update: u } = nu, s = stand(nu), e = s.servers.map((x) => x.echt).find((x) => x?.commit), [kop] = regel(u, s);
    dialog.innerHTML = `<h3>${kop}</h3>
      <p>${u.echt.eigen ? "Je cloud haalt zijn software ergens anders vandaan dan bij Eigen Cloud. Wie hem daar maakt, zorgt er zelf voor dat hij klopt." : "Elke uitgave van Eigen Cloud krijgt een handtekening. Je servers installeren alleen een versie waarvan die klopt, en gaan dat elk zelf na."}</p>
      ${u.echt.eigen ? "" : `<ul class="echt-lijst">${s.servers.map((x) => `<li data-echt="${x.echt ? x.echt.door : "nee"}">${icoon(x.echt && x.echt.door !== "toch" ? "vink" : x.echt ? "let-op" : "klok")}<span><b>${esc(x.naam)}</b><small>${esc(bij(x.echt))}</small></span><span class="versie-nr">${esc(x.versie ?? "?")}</span></li>`).join("")}</ul>
      <details class="fold"><summary>Hoe dat werkt</summary>
        <p>In het echtheidskenmerk staat precies welke software bij een versie hoort. Verandert iemand er iets aan, dan klopt het niet meer en installeert je cloud hem niet. Hij blijft dan gewoon draaien op de versie die hij heeft.</p>
        <p>Er zijn twee bewijzen, en één is genoeg: de handtekening van Eigen Cloud, en een verklaring van GitHub dat de versie daar uit onze broncode is gemaakt. Raakt onze sleutel kwijt, dan werkt je cloud dus toch door. Je hoeft daar niets voor te doen.</p></details>
      ${e ? `<details class="fold"><summary>Gegevens van dit kenmerk</summary><dl class="echt-feiten"><dt>Ondertekend</dt><dd>${esc(moment(e.gemaakt))}</dd><dt>Bewijs</dt><dd>${e.door === "sleutel" ? "Handtekening van Eigen Cloud" : "Verklaring van GitHub"}</dd>${e.sleutel ? `<dt>Sleutel</dt><dd><code>${esc(e.sleutel)}</code></dd>` : ""}<dt>Broncode</dt><dd><a href="${BRON}${encodeURIComponent(e.commit)}" target="_blank" rel="noopener noreferrer">${esc(e.commit.slice(0, 10))}</a></dd></dl></details>` : ""}`}
      <div class="row"><span class="grow"></span><button type="button" class="ghost" data-close>Sluiten</button></div>`;
    dialog.showModal();
  }

  async function doe(knop, body, klaar) {
    const vak = knop.closest(".noodhulp-vak"), msg = vak.querySelector(".form-msg"); knop.disabled = true; msg.textContent = "";
    try { const r = await api("/api/cluster/update", { method: "POST", body }); melding(klaar(r)); getekend = null; await herlaad(); }
    catch (err) { msg.textContent = err.message; msg.className = "form-msg error"; } finally { knop.disabled = false; }
  }
  document.addEventListener("click", (e) => {
    const knop = e.target.closest?.("#echtheid [data-echt-doe]"), o = nu?.update.echt?.onecht; if (!knop) return;
    if (knop.dataset.echtDoe === "uitleg") return open();
    if (knop.dataset.echtDoe === "kijk") return void doe(knop, { check: true }, (r) => (r.update?.echt?.onecht ? "Er is niets veranderd. Deze versie blijft tegengehouden." : "Het klopt nu."));
    if (o && confirm(`Versie ${o.version} toch installeren?\n\nJe cloud kan niet nagaan of deze versie echt van Eigen Cloud is. Doe dit alleen als je van ons hoorde dat het klopt.`)) void doe(knop, { toch: o.version }, () => "Bijwerken gestart.");
  });

  return {
    /** Het scherm ververst elke paar tellen; alleen wat verandert wordt opnieuw getekend. */
    teken(c, opnieuw) {
      const plek = document.querySelector("#echtheid"), u = c.update; if (!plek || !u?.echt) return;
      nu = c; herlaad = opnieuw ?? herlaad;
      const o = u.echt.onecht, [kop, uitleg] = regel(u, stand(c)), vals = !o ? "" : `<div class="noodhulp-vak" role="alert"><h3>Versie ${esc(o.version)} is tegengehouden</h3><p>${esc(o.waarom)}. Daarom is hij niet geïnstalleerd. Je cloud draait gewoon door op versie ${esc(u.current)}, en je hoeft niets te doen.</p>
        <div class="row"><button type="button" class="ghost" data-echt-doe="kijk">Opnieuw kijken</button><button type="button" class="ghost" data-echt-doe="toch">Toch installeren</button></div><p class="form-msg" role="status"></p></div>`;
      const html = `${vals}<button type="button" class="meer-row" data-echt-doe="uitleg">${icoon("beveiligd")}<span class="grow">${kop}<small>${uitleg}</small></span>${icoon("rechts")}</button>`;
      if (html !== getekend || !plek.firstChild) { getekend = html; plek.innerHTML = html; }
    },
    /** Wat er na Nu kijken staat als er een versie is tegengehouden, anders null. */
    gekeken: (u) => (u.echt?.onecht ? `Versie ${u.echt.onecht.version} is tegengehouden. Bij Software staat waarom.` : null),
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
