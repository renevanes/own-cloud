import { dag, moment, nf } from "./backupdoelen.js";

/**
 * Wat je cloud bij Compliance in de gaten houdt: nieuws over lekken in wat jullie gebruiken (src/compliance/lekken.ts), dingen die opvallen in het logboek
 * (signalen.ts) en het bewijs dat bij een voorval is vastgezet (vastzetten.ts). Je cloud legt het voor, de eigenaar zegt wat het is.
 */
const BESLUIT = { gedaan: "Bijgewerkt", niet: "Raakt ons niet" };

export function maakBewaken({ api, esc, toon, mis, dialog, knoppen, ververs, lijsten, stand }) {
  const $ = (s) => dialog.querySelector(s), na = (doen, dan) => async (e) => { const b = e?.currentTarget?.tagName === "BUTTON" ? e.currentTarget : null; if (b) b.disabled = true; try { const r = await doen(); await ververs(); await dan(r); } catch (err) { if (b) b.disabled = false; mis(err); } };

  // ───────── Nieuws over lekken ─────────
  async function lekken(melding = "", bij = null, woorden = false) {
    let l = bij; try { l ??= await api("/api/compliance/lekken"); } catch (err) { return mis(err); }
    const open = l.regels.filter((x) => !x.besluit), klaar = l.regels.filter((x) => x.besluit), mag = l.beheer && !stand().dicht;
    toon(`<h3>Nieuws over lekken</h3><p>${l.volgt ? "Je cloud leest elke dag de waarschuwingen van het Nationaal Cyber Security Centrum. Je ziet alleen wat gaat over iets wat jullie gebruiken." : l.uit ? "Je cloud leest dit nu niet. Dat zet je aan bij Wat je cloud zelf doet." : "Heb je hier iets vastgelegd, dan leest je cloud voortaan elke dag de waarschuwingen van het Nationaal Cyber Security Centrum."}</p>
      ${l.volgt ? `<p class="muted">${l.gelukt ? `Laatst gelezen op ${esc(dag(l.gelukt))}.` : "Nog niet gelezen. Dat gebeurt binnen een uur."}${l.fout ? " De laatste keer lukte het niet. Je cloud probeert het morgen opnieuw." : ""}</p>` : ""}<p class="form-msg ok" role="status">${esc(melding)}</p>
      ${open.length ? `<h4>Om na te kijken</h4><p class="muted">Zet overal de laatste updates op. Daarna vink je het hier af.</p><ul class="feature-list cp-vinken">${open.map((x) => `<li><label class="check"><input type="checkbox" checked data-vink="${esc(x.id)}" aria-label="${esc(x.titel)}"></label><details class="grow" data-geen-icoon><summary>${esc(x.titel)}</summary><p class="muted">${esc(dag(x.at))}. Het gaat over ${esc(x.raakt.join(", "))}.</p>${x.tekst ? `<p>${esc(x.tekst)}</p>` : ""}<p><a href="${esc(x.link)}" target="_blank" rel="noopener noreferrer">Lees het hele bericht</a></p></details></li>`).join("")}</ul>
        ${mag ? `<div class="row"><button type="button" class="ghost" data-besluit="niet">Raakt ons niet</button><span class="grow"></span><button type="button" class="primary" data-besluit="gedaan">Bijgewerkt</button></div>` : ""}` : l.gelukt ? `<p>Er is nu niets om na te kijken.</p>` : ""}
      ${klaar.length ? `<details class="fold"><summary>Al nagekeken<span class="fold-state">${nf(klaar.length)}</span></summary><ul class="feature-list">${klaar.map((x) => `<li><span class="grow">${esc(x.titel)}<small>${BESLUIT[x.besluit]}, door ${esc(x.naam)} op ${esc(dag(x.besloten))}</small></span></li>`).join("")}</ul></details>` : ""}
      <details class="fold" ${woorden ? "open" : ""}><summary>Waar je cloud op let<span class="fold-state">${nf(l.op.length)}</span></summary><p>${l.op.length ? `${esc(l.op.join(", "))}.` : "Nog nergens op. Zet hieronder wat jullie gebruiken."}</p><p class="muted">Dit komt van de toestellen die inloggen en uit de lijst Apparaten en programma's.</p>
        ${mag ? `<form class="form"><label>Ook letten op<textarea name="woorden" rows="3" maxlength="3000" placeholder="Bijvoorbeeld Adobe Acrobat">${esc(l.woorden.join("\n"))}</textarea><small class="muted">Eén programma of merk per regel.</small></label><div class="row"><span class="grow"></span><button class="ghost">Opslaan</button></div></form>` : ""}</details>
      <p class="error" role="alert"></p>${knoppen()}`);
    for (const b of dialog.querySelectorAll("[data-besluit]")) b.onclick = na(() => { const ids = [...dialog.querySelectorAll("[data-vink]:checked")].map((x) => x.dataset.vink); if (!ids.length) throw new Error("Zet eerst een vinkje bij een bericht"); return api("/api/compliance/lekken", { method: "POST", body: { ids, besluit: b.dataset.besluit } }); }, (r) => lekken("Opgeslagen.", r));
    const form = $("form"); if (form) form.onsubmit = (e) => { e.preventDefault(); void na(() => api("/api/compliance/lekken/woorden", { method: "PUT", body: { woorden: form.woorden.value.split("\n").map((w) => w.trim()).filter(Boolean) } }), (r) => lekken("Opgeslagen.", r, true))(); };
  }

  // ───────── Iets opvallends ─────────
  function signaal(id) {
    const s = stand().signalen.find((x) => x.id === id); if (!s) return;
    toon(`<h3>${esc(s.titel)}</h3><p>${esc(dag(s.at))}. ${esc(s.uitleg)}</p><p class="muted">Je cloud weet niet of dit kwaad kan. Klopt het niet, schrijf het dan op. Je cloud bewaart er meteen de logboeken bij.</p>
      <p class="error" role="alert"></p><div class="row"><button type="button" class="ghost" data-klopt>Dit klopt</button><span class="grow"></span><button type="button" class="primary" data-voorval>Opschrijven als voorval</button></div>${knoppen()}`);
    const stuur = (besluit) => api(`/api/compliance/signaal/${encodeURIComponent(id)}`, { method: "POST", body: { besluit } });
    $("[data-klopt]").onclick = na(() => stuur("klopt"), () => dialog.close()); $("[data-voorval]").onclick = na(() => stuur("voorval"), (r) => lijsten.open("voorvallen", "Opgeslagen.", r.voorval));
  }

  // ───────── Bewijs bij een voorval ─────────
  /** Vult het vak in het venster van een voorval. Lukt het niet, dan blijft de rest van het venster gewoon staan. */
  async function bewijs(r) {
    const vak = $("[data-bewijs]"); if (!vak) return;
    const teken = (b) => {
      if (!vak.isConnected) return;
      vak.innerHTML = `<details class="fold"><summary>Bewijs<span class="fold-state">${b.regels.length ? nf(b.regels.length) : "Nog niets"}</span></summary><p class="muted">Een logboek wordt na een tijd opgeruimd. Hier blijft bewaard wat erin stond, vanaf drie dagen voor het voorval.</p>
        ${b.regels.length ? `<ul class="feature-list">${b.regels.map((v) => `<li><span class="grow">${esc(moment(v.at))}<small>${v.aantal === 1 ? "1 regel" : `${nf(v.aantal)} regels`}. ${v.klopt ? "Niet gewijzigd sinds het is bewaard." : "Let op: dit is later gewijzigd."}</small></span>${stand().beheer ? `<a class="btn ghost" href="/api/compliance/bewijs/${esc(v.id)}" download>Downloaden</a>` : ""}</li>`).join("")}</ul>` : ""}
        ${stand().beheer && !stand().dicht && b.regels.length < b.meest ? `<div class="row"><button type="button" class="ghost" data-vastzetten>Logboeken nu bewaren</button></div>` : ""}<p class="error" role="alert"></p></details>`;
      const knop = vak.querySelector("[data-vastzetten]"), adres = `/api/compliance/voorval/${encodeURIComponent(r.id)}/bewijs`;
      if (knop) knop.onclick = async () => { knop.disabled = true; try { await api(adres, { method: "POST" }); teken(await api(adres)); vak.querySelector("details").open = true; } catch (err) { knop.disabled = false; vak.querySelector("[role=alert]").textContent = err.message; } };
    };
    try { teken(await api(`/api/compliance/voorval/${encodeURIComponent(r.id)}/bewijs`)); } catch { /* dan zonder */ }
  }
  // ───────── Een klant wiens gegevens je bewaart ─────────
  function verwerker() {
    const { aan, getekend } = stand().verwerker;
    toon(`<h3>Verwerkersovereenkomst voor een klant</h3><p>Bewaar of verwerk je voor een klant gegevens van mensen, zoals bij een loonadministratie? Dan leg je samen vast wat je ermee mag en hoe je ze beveiligt. De privacywet vraagt dat (artikel 28 van de AVG).</p>
      <p>Je cloud vult in wat hij weet: hoe je de gegevens beveiligt en welke bedrijven je helpen. Jij kiest de klant, leest de tekst na en geeft de link door. De klant ondertekent op zijn telefoon of computer.</p>${getekend ? `<p class="muted">${getekend === 1 ? "1 klant tekende er al een." : `${nf(getekend)} klanten tekenden er al een.`}</p>` : ""}
      ${aan ? "" : `<p>Dit gaat met Ondertekenen. Dat staat bij jou nog uit.</p>`}${knoppen()}<div class="row"><span class="grow"></span><a class="btn primary" href="${aan ? "#deel/tekenen/contract/verwerker" : "#meer/tekenen"}">${aan ? "Overeenkomst maken" : "Ondertekenen bekijken"}</a></div>`);
  }
  return { lekken, signaal, bewijs, verwerker };
}
