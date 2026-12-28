import { icoon } from "/shared/iconen.js";
import { plat } from "/shared/plat.js";
import { planVan } from "/features/snel.js";
import { ava, bewaarTekst, naamVan } from "./woorden.js";

/** De vensters van Chat: een nieuw gesprek, alles over een gesprek, en wat je met een bericht kunt doen. */
const KORT = 9, NAAR = { bestand: ["Bestand openen", "bestand"], klant: ["Klant openen", "bedrijf"], project: ["Naar Werk", "map"] };

/** `op` = { ga, ververs, weg, gesprek() }. */
export function maakVensters(kit, op) {
  const { api, esc, me, delen, melding, gast } = kit, ik = () => me().id;
  const dlg = document.createElement("dialog"); dlg.className = "dlg"; dlg.id = "chatDlg"; document.body.append(dlg);
  const $ = (s) => dlg.querySelector(s), kop = (t, terug) => `<div class="row">${terug ? `<button type="button" class="ghost icoonknop" data-terug aria-label="Terug">${icoon("links")}</button>` : ""}<h3 class="grow">${esc(t)}</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-close]")) dlg.close(); });
  function open(html) { dlg.onchange = dlg.oninput = null; dlg.innerHTML = html; if (!dlg.open) dlg.showModal(); }
  const rij = (id, ic, naam, klein = "", klas = "") => `<li><button type="button" class="meer-row ${klas}" data-doe="${id}">${icoon(ic)}<span class="grow">${esc(naam)}${klein ? `<small>${esc(klein)}</small>` : ""}</span></button></li>`;
  const mis = (err) => { const p = $(".error"); if (p) p.textContent = err.status ? err.message : "Geen verbinding met je cloud. Probeer het zo opnieuw."; else melding(err.message); };
  /** Knoppen in een lijst: `doe[id]()`; gaat het mis, dan staat dat eronder. */
  const knoppen = (doe) => { $("ul").onclick = async (e) => { const k = e.target.closest("[data-doe]"); if (!k) return; k.disabled = true; try { await doe[k.dataset.doe](); } catch (err) { mis(err); } finally { k.disabled = false; } }; };

  // ───────── Een nieuw gesprek ─────────

  const keuze = (m, soort, klein = "") => `<li><button type="button" class="meer-row" data-${soort}="${m.id}">${soort === "mens" ? ava(m.naam, esc) : `<span class="ava chat-ding" aria-hidden="true">${icoon(soort === "groep" ? "personen" : "map")}</span>`}<span class="grow">${esc(m.naam)}${klein ? `<small>${esc(klein)}</small>` : ""}</span></button></li>`;
  /** Een lijst mensen om aan te vinken, met zoeken zodra het er veel zijn. */
  const vinkjes = (mensen) => `${mensen.length > KORT ? '<input type="search" data-zoek placeholder="Zoek een naam" aria-label="Zoek een naam" autocomplete="off">' : ""}<ul class="files-acts kies">${mensen.map((m) => `<li data-naam="${esc(plat(m.naam))}"><label class="check"><input type="checkbox" name="wie" value="${m.id}"><span class="grow">${esc(m.naam)}${m.gast ? " <small>Gast</small>" : ""}</span></label></li>`).join("")}</ul>`;
  const zoekbaar = () => { const z = $("[data-zoek]"); if (z) z.oninput = () => { const q = plat(z.value.trim()); for (const li of dlg.querySelectorAll("[data-naam]")) li.hidden = !li.dataset.naam.includes(q); }; };
  const gekozen = () => [...dlg.querySelectorAll("[name=wie]:checked")].map((i) => Number(i.value));

  async function nieuw() {
    let r; try { r = await api("/api/chat/mensen"); } catch (err) { return melding(err.status ? err.message : "Geen verbinding met je cloud. Probeer het zo opnieuw."); }
    const alleen = !r.mensen.length, begin = async (wat) => { try { const { id } = await api("/api/chat/gesprekken", { method: "POST", body: wat }); dlg.close(); op.ga(String(id)); } catch (err) { mis(err); } };
    open(`${kop("Nieuw gesprek")}${r.mensen.length > KORT ? '<input type="search" data-zoek placeholder="Zoek een naam" aria-label="Zoek een naam" autocomplete="off">' : ""}<ul class="files-acts kies">
        ${r.mensen.length > 1 ? `<li><button type="button" class="meer-row" data-samen><span class="ava chat-ding" aria-hidden="true">${icoon("persoon-erbij")}</span><span class="grow">Met meer mensen<small>Kies zelf wie er meedoet</small></span></button></li>` : ""}
        ${r.groepen.map((g) => keuze(g, "groep", g.aantal === 1 ? "Groep, alleen jij" : `Groep, ${g.aantal} mensen`)).join("")}${r.projecten.map((p) => keuze(p, "project", `Project, ${p.klant}`)).join("")}${r.mensen.map((m) => keuze(m, "mens", m.gast ? "Gast van buiten je cloud" : "")).join("")}
        <li><button type="button" class="meer-row" data-mens="${ik()}"><span class="ava chat-ding" aria-hidden="true">${icoon("notitie")}</span><span class="grow">Aan jezelf<small>Een linkje, een foto of iets om te onthouden</small></span></button></li></ul>
      ${alleen ? `<p class="muted">Er is nog niemand anders in je cloud.</p><div class="row-actions">${me().owner ? '<a class="btn ghost" href="#instellingen/gebruikers" data-close>Iemand erbij zetten</a>' : ""}<a class="btn ghost" href="#instellingen/gasten" data-close>Een gast uitnodigen</a></div>` : ""}<p class="error" role="alert"></p>`);
    const z = $("[data-zoek]"); if (z) z.oninput = () => { const q = plat(z.value.trim()); for (const li of dlg.querySelectorAll(".files-acts li")) li.hidden = !!q && !plat(li.textContent).includes(q); };
    $("ul").onclick = (e) => { const k = e.target.closest("button"); if (!k) return; if ("samen" in k.dataset) return samen(r.mensen); const over = ["groep", "project"].find((o) => k.dataset[o]); return begin(over ? { over, ding: k.dataset[over] } : { mens: Number(k.dataset.mens) }); };
  }
  function samen(mensen) {
    open(`<form>${kop("Met meer mensen", true)}<label>Naam van het gesprek<input name="naam" maxlength="80" autocomplete="off" placeholder="Bijvoorbeeld Weekend weg"></label>${vinkjes(mensen)}<p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary" disabled>Beginnen</button></div></form>`);
    zoekbaar(); const knop = $("button.primary"); dlg.onchange = () => { knop.disabled = !gekozen().length; }; $("[data-terug]").onclick = () => nieuw();
    $("form").onsubmit = async (e) => { e.preventDefault(); knop.disabled = true; try { const { id } = await api("/api/chat/gesprekken", { method: "POST", body: { mensen: gekozen(), naam: e.target.elements.naam.value } }); dlg.close(); op.ga(String(id)); } catch (err) { knop.disabled = false; mis(err); } };
  }

  // ───────── Over dit gesprek ─────────

  function gesprek(g, bewaren) {
    const eigen = g.soort === "mensen", baas = eigen && g.begonnen, anderen = g.mensen.filter((m) => m.id !== ik()), naar = !gast && NAAR[g.soort];
    const stuur = (methode, body, pad = "") => api(`/api/chat/${g.id}${pad}`, { method: methode, ...(body ? { body } : {}) }), klaar = async () => { dlg.close(); await op.ververs(); };
    open(`${kop(naamVan(g, ik()))}${g.soort === "mens" ? "" : `<ul class="feature-list chat-wie">${g.mensen.map((m) => `<li>${ava(m.naam, esc)}<span class="grow">${esc(m.id === ik() ? "Jij" : m.naam)}${m.gast ? "<small>Gast van buiten je cloud</small>" : ""}</span>${baas && m.id !== ik() ? `<button type="button" class="ghost icoonknop" data-eruit="${m.id}" aria-label="${esc(m.naam)} uit dit gesprek halen">${icoon("sluit")}</button>` : ""}</li>`).join("")}</ul>`}
      <ul class="files-acts" data-geen-icoon>${eigen && !gast ? rij("erbij", "persoon-erbij", "Iemand erbij zetten", "Die ziet alleen wat er vanaf dan geschreven wordt") + rij("naam", "schrijf", "Naam veranderen") : ""}${naar ? rij("naar", naar[1], naar[0]) : ""}
        ${g.zelf || gast ? "" : g.stil ? rij("stil", "bel", "Niet meer stil", "Nieuwe berichten tellen weer mee op de knop Chat") : rij("stil", "maan", "Stil zetten", "Nieuwe berichten tellen niet mee op de knop Chat")}${rij("leeg", "prullenbak", "Leegmaken", g.zelf ? "" : "Alleen voor jou, de anderen houden hun berichten")}${eigen ? rij("weg", "uit", "Uit dit gesprek gaan", "", "danger") : ""}</ul>
      <p class="muted">${bewaarTekst(bewaren)}${g.ding ? " Wie hier meepraat volgt vanzelf wie erbij mag." : ""}</p><p class="error" role="alert"></p>`);
    const lijst = dlg.querySelector(".files-acts"), doe = {
      erbij: async () => {
        const er = new Set(g.mensen.map((m) => m.id)), l = (await api("/api/chat/mensen")).mensen.filter((m) => !er.has(m.id)); if (!l.length) throw Object.assign(new Error("Iedereen doet al mee."), { status: 400 });
        open(`<form>${kop("Iemand erbij zetten")}${vinkjes(l)}<p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary" disabled>Erbij zetten</button></div></form>`);
        zoekbaar(); dlg.onchange = () => { $("button.primary").disabled = !gekozen().length; }; $("form").onsubmit = async (e) => { e.preventDefault(); try { await stuur("POST", { mensen: gekozen() }, "/leden"); await klaar(); } catch (err) { mis(err); } };
      },
      naam: () => {
        open(`<form>${kop("Naam veranderen")}<label>Naam van het gesprek<input name="naam" maxlength="80" autocomplete="off" value="${esc(g.naam)}"></label><p class="error" role="alert"></p><div class="row"><span class="grow"></span><button class="primary">Opslaan</button></div></form>`); $("input").select();
        $("form").onsubmit = async (e) => { e.preventDefault(); try { await stuur("PATCH", { naam: e.target.elements.naam.value }); await klaar(); } catch (err) { mis(err); } };
      },
      naar: async () => {
        const f = g.soort === "bestand" ? await api(`/api/bestanden/${g.ding}`) : null; dlg.close();
        if (f && !f.isMap) return delen.bestanden.view(f); location.hash = f ? `#bestanden/${f.id}` : g.soort === "klant" ? `#werk/klant/${g.ding}` : "#werk";
      },
      stil: async () => { await stuur("PATCH", { stil: !g.stil }); await klaar(); },
      leeg: async () => { if (!confirm(g.zelf ? "Alle berichten hier weghalen?" : "Alle berichten hier weghalen? Dat geldt alleen voor jou.")) return; await stuur("POST", {}, "/leeg"); dlg.close(); op.weg(); },
      weg: async () => { if (!confirm("Uit dit gesprek gaan? Je ziet de berichten dan niet meer.")) return; await stuur("DELETE", null, `/leden/${ik()}`); dlg.close(); gast ? kit.terug() : op.weg(); },
    };
    lijst.onclick = async (e) => { const k = e.target.closest("[data-doe]"); if (!k) return; k.disabled = true; try { await doe[k.dataset.doe](); } catch (err) { mis(err); } finally { k.disabled = false; } };
    dlg.querySelector(".chat-wie")?.addEventListener("click", async (e) => {
      const m = anderen.find((x) => x.id === Number(e.target.closest("[data-eruit]")?.dataset.eruit)); if (!m || !confirm(`${m.naam} uit dit gesprek halen?`)) return;
      try { await stuur("DELETE", null, `/leden/${m.id}`); await klaar(); } catch (err) { mis(err); }
    });
  }

  // ───────── Een bericht ─────────

  function bericht(b, g) {
    const eigen = b.van === ik(), tekst = b.tekst.trim(), kort = (tekst || b.bijlagen.map((x) => x.naam).join(", ")).replace(/\s+/g, " ").slice(0, 80);
    open(`${kop(kort)}<ul class="files-acts" data-geen-icoon>${g.weg ? "" : rij("antwoord", "antwoord", "Antwoorden")}${tekst ? rij("kopie", "kopieer", "Tekst kopiëren") : ""}
      ${tekst && !gast ? rij("taak", "taken", "Taak van maken") + rij("afspraak", "agenda", "Afspraak van maken") : ""}${eigen && !g.weg ? rij("wijzig", "schrijf", "Wijzigen") : ""}${eigen ? rij("weg", "prullenbak", "Weghalen", g.zelf ? "" : "Bij iedereen in dit gesprek", "danger") : ""}</ul><p class="error" role="alert"></p>`);
    /** De eerste regel wordt de titel; een dag of tijd daarin begrijpt de app zelf (features/snel.js). De rest gaat mee als notitie. */
    const plan = (soort) => { dlg.close(); const [regel, ...rest] = tekst.split("\n"), p = planVan(regel.slice(0, 300), soort); return delen.vandaag.aanpassen({ ...p, titel: (p.titel || regel).slice(0, 200), notitie: (regel.length > 200 ? tekst : rest.join("\n").trim()) || undefined }); };
    knoppen({
      antwoord: () => { dlg.close(); op.gesprek().antwoord(b); }, wijzig: () => { dlg.close(); op.gesprek().wijzig(b); },
      kopie: async () => { await navigator.clipboard.writeText(b.tekst); dlg.close(); melding("Gekopieerd.", null, 2000); },
      taak: () => plan("taak"), afspraak: () => plan("afspraak"),
      weg: async () => { if (!g.zelf && !confirm("Dit bericht bij iedereen weghalen?")) return; await api(`/api/chat/${g.id}/berichten/${b.nr}`, { method: "DELETE" }); dlg.close(); op.gesprek().weg(b); },
    });
  }
  function geenVideo(err) {
    if (err.status !== 404) return melding(err.status ? err.message : "Geen verbinding met je cloud. Probeer het zo opnieuw.");
    open(`${kop("Videogesprek")}<p>Kies eerst met welke dienst je belt. Daarna maakt deze knop een link en zet die klaar in het gesprek.</p><div class="row"><span class="grow"></span><a class="btn primary" href="#instellingen/koppelingen" data-close>Naar Koppelingen</a></div>`);
  }
  return { nieuw, gesprek, bericht, geenVideo };
}
