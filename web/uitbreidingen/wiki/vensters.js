import { icoon } from "/shared/iconen.js";
import { verschil } from "/shared/verschil.js";
import { maakBoom } from "./boom.js";
import { lees } from "./lezen.js";
import { SJABLONEN } from "./sjablonen.js";
import { moment, noem, titelVan, zin } from "./woorden.js";

/** De vensters van de wiki: iets nieuws, verplaatsen en kopiëren, labels, eerdere versies en alles over een ruimte. */
const PER_KEER = 6;

/** `op` = { ga, ververs, ruimtes(): de lijst met ruimtes, dicht(): er staat niets meer open }. */
export function maakVensters(kit, op) {
  const { api, esc, delen, melding } = kit, dlg = document.createElement("dialog"); dlg.className = "dlg wiki-dlg"; dlg.id = "wikiDlg"; document.body.append(dlg);
  const $ = (s) => dlg.querySelector(s), $$ = (s) => [...dlg.querySelectorAll(s)];
  const kop = (t, terug) => `<div class="row">${terug ? `<button type="button" class="ghost icoonknop" data-terug aria-label="Terug">${icoon("links")}</button>` : ""}<h3 class="grow">${esc(t)}</h3><button type="button" class="ghost icoonknop" data-close aria-label="Sluiten">${icoon("sluit")}</button></div>`;
  const rij = (id, ic, naam, klein = "", klas = "") => `<li><button type="button" class="meer-row ${klas}" data-doe="${id}">${icoon(ic)}<span class="grow">${esc(naam)}${klein ? `<small>${esc(klein)}</small>` : ""}</span></button></li>`;
  const voet = (knop, annuleer = true) => `<p class="error" role="alert"></p><div class="row"><span class="grow"></span>${annuleer ? '<button type="button" class="ghost" data-close>Annuleren</button>' : ""}${knop ? `<button class="primary" data-geen-icoon>${knop}</button>` : ""}</div>`;
  const mis = (err) => { const p = $(".error"); if (dlg.open && p) p.textContent = zin(err); else melding(zin(err)); };
  dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-close]")) dlg.close(); }); dlg.addEventListener("close", () => op.dicht?.());
  function open(html, terug) { dlg.onchange = dlg.oninput = null; dlg.innerHTML = html; if (!dlg.open) dlg.showModal(); dlg.scrollTop = 0; if (terug) $("[data-terug]").onclick = terug; }
  /** Eén tegelijk; gaat het mis, dan staat dat eronder. */
  const doe = async (knop, werk) => { if (knop) knop.disabled = true; try { return await werk(); } catch (err) { mis(err); } finally { if (knop) knop.disabled = false; } };
  const formulier = (werk) => { $("form").onsubmit = (e) => { e.preventDefault(); void doe($("form .primary"), () => werk(e.target.elements)); }; };
  const knoppen = (wat) => { $("ul").onclick = (e) => { const k = e.target.closest("[data-doe]"); if (k) void doe(k, () => wat[k.dataset.doe]()); }; };
  const schrijfbaar = () => op.ruimtes().filter((r) => r.schrijven), streep = (d) => "\u2003".repeat(Math.min(6, d));
  const ruimteKeuze = (nu) => `<label>Ruimte<select name="ruimte">${schrijfbaar().map((r) => `<option value="${r.id}" ${r.id === nu ? "selected" : ""}>${esc(r.naam)}</option>`).join("")}</select></label>`;
  /** Onder welke pagina iets komt. `zonder` = de tak die zelf verhuist. */
  const plekOpties = (boom, nu, zonder) => `<option value="">Bovenaan in deze ruimte</option>${boom.lijst(zonder).map(({ p, diep }) => `<option value="${p.id}" ${p.id === nu ? "selected" : ""}>${streep(diep)}${esc(titelVan(p))}</option>`).join("")}`;
  const haalRuimte = async (id) => { const r = await api(`/api/wiki/ruimtes/${id}`); return { ...r, boom: maakBoom(r.paginas) }; };

  // ───────── Iets nieuws ─────────

  /** `titel` en `tekst` staan er al als een ander onderdeel een pagina wil maken. Geeft de nieuwe pagina, of null als je het laat. */
  async function nieuw({ ruimte, boven = null, titel = "", tekst } = {}) {
    if (!schrijfbaar().length) { const r = await nieuweRuimte(); if (!r) return null; ruimte = r.id; }
    const begin = schrijfbaar().some((r) => r.id === ruimte) ? ruimte : schrijfbaar()[0].id; let r; try { r = await haalRuimte(begin); } catch (err) { melding(zin(err)); return null; }
    return new Promise((klaar) => {
      let gemaakt = null; const eigen = () => r.sjablonen.map((s) => `<option value="${s.id}">${esc(titelVan(s))}</option>`).join("");
      open(`<form>${kop("Nieuwe pagina")}<label>Titel<input name="titel" maxlength="300" autocomplete="off" value="${esc(titel)}" placeholder="Bijvoorbeeld Zo werkt de verwarming"></label>
        ${schrijfbaar().length > 1 ? ruimteKeuze(begin) : ""}<label>Onder<select name="boven">${plekOpties(r.boom, boven)}</select></label>
        ${tekst === undefined ? `<label>Beginnen met<select name="sjabloon">${SJABLONEN.map((s) => `<option value="${s.id}">${esc(s.naam)}</option>`).join("")}<optgroup label="Sjablonen van deze ruimte" ${r.sjablonen.length ? "" : "hidden"}>${eigen()}</optgroup></select></label>` : ""}${voet("Maken")}</form>`);
      const f = $("form").elements, sluit = () => { dlg.removeEventListener("close", sluit); klaar(gemaakt); }; dlg.addEventListener("close", sluit); f.titel.focus();
      if (f.ruimte) f.ruimte.onchange = () => doe(f.ruimte, async () => { r = await haalRuimte(Number(f.ruimte.value)); f.boven.innerHTML = plekOpties(r.boom, null); const g = $("optgroup"); if (g) { g.innerHTML = eigen(); g.hidden = !r.sjablonen.length; } });
      formulier(async (v) => {
        const vast = SJABLONEN.find((s) => s.id === v.sjabloon?.value), body = { ruimte: r.id, boven: Number(v.boven.value) || null, titel: v.titel.value };
        gemaakt = tekst !== undefined || vast ? await api("/api/wiki/paginas", { method: "POST", body: { ...body, tekst: tekst ?? vast.regels.join("\n") } }) : await api(`/api/wiki/paginas/${v.sjabloon.value}/kopie`, { method: "POST", body }); dlg.close();
      });
    });
  }
  /** Geeft de nieuwe ruimte, of null als je het laat. */
  function nieuweRuimte(naam = "") {
    return new Promise((klaar) => {
      let gemaakt = null; open(`<form>${kop("Nieuwe ruimte")}<p class="muted">Een ruimte is een groep pagina's die bij elkaar horen. Je kiest per ruimte met wie je hem deelt.</p>${velden({ naam })}${voet("Maken")}</form>`);
      const sluit = () => { dlg.removeEventListener("close", sluit); klaar(gemaakt); }; dlg.addEventListener("close", sluit); $("[name=naam]").focus();
      formulier(async (v) => { gemaakt = await api("/api/wiki/ruimtes", { method: "POST", body: { naam: v.naam.value, uitleg: v.uitleg.value } }); await op.ververs(); dlg.close(); });
    });
  }
  const velden = (r) => `<label>Naam<input name="naam" required maxlength="80" autocomplete="off" value="${esc(r.naam)}" placeholder="Bijvoorbeeld Handleidingen"></label><label>Waar gaat het over?<input name="uitleg" maxlength="300" autocomplete="off" value="${esc(r.uitleg ?? "")}" placeholder="Bijvoorbeeld Hoe alles in huis werkt"></label>`;

  // ───────── Over een ruimte ─────────

  function ruimte(r) {
    open(`${kop(r.naam)}${r.uitleg ? `<p class="muted">${esc(r.uitleg)}</p>` : ""}<ul class="files-acts">
      ${r.beheer ? rij("deel", "delen", "Delen", r.gedeeld ? "Deze ruimte is gedeeld" : "Alleen jij ziet deze ruimte") + rij("naam", "schrijf", "Naam en uitleg") : ""}${r.schrijven ? rij("nieuw", "plus", "Nieuwe pagina") : ""}${r.sjablonen?.length && r.schrijven ? rij("sjablonen", "sjabloon", "Sjablonen", r.sjablonen.length === 1 ? "1 sjabloon van deze ruimte" : `${r.sjablonen.length} sjablonen van deze ruimte`) : ""}
      ${r.beheer && !r.eigenaar && delen.omgevingen.meer() ? rij("omgeving", "wissel", "Naar een andere omgeving") : ""}${r.deling && !r.beheer ? rij("stop", "uit", "Niet meer met mij delen", `Van ${r.eigenaar}`, "danger") : ""}${r.beheer ? rij("weg", "prullenbak", "Weggooien", "Met alle pagina's erin", "danger") : ""}</ul>
      ${r.beheer ? "" : `<p class="muted">${esc(r.schrijven ? `Van ${r.eigenaar}. Jij mag meeschrijven.` : `Van ${r.eigenaar}. Jij mag lezen en reageren.`)}</p>`}<p class="error" role="alert"></p>`);
    knoppen({
      deel: () => { dlg.close(); delen.gezin.deel({ kind: "wiki", id: r.id, naam: r.naam }); }, nieuw: async () => { dlg.close(); const p = await nieuw({ ruimte: r.id }); if (p) op.ga(`${p.id}/schrijf`); }, sjablonen: () => sjablonen(r),
      omgeving: () => { dlg.close(); delen.verplaatsen.kies("wiki", r.id, { naam: r.naam, klaar: () => op.ververs() }); },
      naam: () => { open(`<form>${kop("Naam en uitleg", true)}${velden(r)}${voet("Opslaan", false)}</form>`, () => ruimte(r)); formulier(async (v) => { await api(`/api/wiki/ruimtes/${r.id}`, { method: "PATCH", body: { naam: v.naam.value, uitleg: v.uitleg.value } }); dlg.close(); await op.ververs(); }); },
      stop: async () => { if (!confirm("Deze ruimte verdwijnt bij jou. De eigenaar houdt hem. Doorgaan?")) return; await api(`/api/sharing/${r.deling}`, { method: "DELETE" }); dlg.close(); op.ga(); await op.ververs(); },
      weg: async () => { await api(`/api/wiki/ruimtes/${r.id}`, { method: "DELETE" }); dlg.close(); op.ga(); await op.ververs(); melding(`${r.naam} ligt in de prullenbak.`, async () => { await api(`/api/wiki/weg/ruimte/${r.id}/terug`, { method: "POST", body: {} }); await op.ververs(); op.ga(`r${r.id}`); }); },
    });
  }
  function sjablonen(r) {
    open(`${kop("Sjablonen", true)}<p class="muted">Een nieuwe pagina in deze ruimte kan hiermee beginnen.</p><ul class="files-acts">${r.sjablonen.map((s) => `<li><button type="button" class="meer-row" data-sjabloon="${s.id}">${icoon("sjabloon")}<span class="grow">${esc(titelVan(s))}</span></button></li>`).join("")}</ul>`, () => ruimte(r));
    $("ul").onclick = (e) => { const k = e.target.closest("[data-sjabloon]"); if (k) { dlg.close(); op.ga(k.dataset.sjabloon); } };
  }

  // ───────── Over een pagina ─────────

  /** Verplaatsen of een kopie maken: allebei kiezen waar hij komt. */
  async function plaats(p, kopie) {
    let r; try { r = await haalRuimte(p.ruimte.id); } catch (err) { return mis(err); } const mee = r.boom.alles(p.id).length, start = schrijfbaar().some((x) => x.id === p.ruimte.id) ? p.ruimte.id : schrijfbaar()[0]?.id; if (!start) return melding("Er is geen ruimte waar jij in mag schrijven."); if (start !== r.id) r = await haalRuimte(start);
    const opties = () => plekOpties(r.boom, r.id === p.ruimte.id ? p.boven : null, kopie ? undefined : p.id);
    open(`<form>${kop(kopie ? "Kopie maken" : "Verplaatsen")}${kopie ? `<label>Titel<input name="titel" maxlength="300" autocomplete="off" value="${esc(`${titelVan(p)} (kopie)`)}"></label>` : ""}${schrijfbaar().length > 1 ? ruimteKeuze(start) : ""}<label>Onder<select name="boven">${opties()}</select></label>
      ${mee ? (kopie ? `<label class="check"><input type="checkbox" name="mee"><span class="grow">${mee === 1 ? "Ook de pagina hieronder" : `Ook de ${mee} pagina's hieronder`}</span></label>` : `<p class="muted">${mee === 1 ? "De pagina hieronder gaat mee." : `De ${mee} pagina's hieronder gaan mee.`}</p>`) : ""}${voet(kopie ? "Kopie maken" : "Verplaatsen")}</form>`);
    const f = $("form").elements; if (f.ruimte) f.ruimte.onchange = () => doe(f.ruimte, async () => { r = await haalRuimte(Number(f.ruimte.value)); f.boven.innerHTML = opties(); });
    formulier(async (v) => {
      const boven = Number(v.boven.value) || null; if (kopie) { const n = await api(`/api/wiki/paginas/${p.id}/kopie`, { method: "POST", body: { ruimte: r.id, boven, titel: v.titel.value, mee: !!v.mee?.checked } }); dlg.close(); await op.ververs(); return op.ga(String(n.id)); }
      const { was } = await api(`/api/wiki/paginas/${p.id}/plek`, { method: "POST", body: { ruimte: r.id, boven } }); dlg.close(); await op.ververs(); melding(`${titelVan(p)} is verplaatst.`, async () => { await api(`/api/wiki/paginas/${p.id}/plek`, { method: "POST", body: was }); await op.ververs(); });
    });
  }
  function labels(p, alle, klaar) {
    open(`<form>${kop("Labels")}<p class="muted">Met een label vind je pagina's terug die bij elkaar horen, ook als ze ergens anders staan.</p><label>Labels, met een komma ertussen<input name="labels" autocomplete="off" value="${esc(p.labels.join(", "))}" placeholder="Bijvoorbeeld huis, verzekering"></label>
      ${alle.length ? `<div class="wiki-chips" role="group" aria-label="Labels in deze ruimte" data-geen-icoon>${alle.slice(0, 20).map((l) => `<button type="button" data-label="${esc(l.label)}">${esc(l.label)}</button>`).join("")}</div>` : ""}${voet("Opslaan")}</form>`);
    const veld = $("[name=labels]"), nu = () => veld.value.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean), bij = () => { for (const k of $$("[data-label]")) k.setAttribute("aria-pressed", String(nu().includes(k.dataset.label))); }; bij(); veld.oninput = bij;
    const l = $(".wiki-chips"); if (l) l.onclick = (e) => { const k = e.target.closest("[data-label]")?.dataset.label; if (!k) return; const n = nu(); veld.value = (n.includes(k) ? n.filter((x) => x !== k) : [...n, k]).join(", "); bij(); };
    formulier(async () => { const r = await api(`/api/wiki/paginas/${p.id}`, { method: "PATCH", body: { labels: nu() } }); dlg.close(); klaar(r.labels); });
  }

  // ───────── Eerdere versies ─────────

  /** Wat er tussen twee teksten anders werd, per regel, met één regel eromheen. */
  function anders(oud, nieuw, opties) {
    const a = oud.split("\n"), b = nieuw.split("\n"), v = verschil(a, b); if (!v) return ""; const toon = (r, klas) => (r.length ? `<div class="wiki-anders ${klas}">${lees(r.join("\n"), opties)}</div>` : ""); let uit = "", tot = 0;
    for (const s of v) { const begin = Math.max(tot, s.b[0] - 1); if (begin > tot || !uit && begin) uit += '<div class="wiki-sprong" aria-hidden="true">⋯</div>'; uit += toon(b.slice(begin, s.b[0]), "") + toon(a.slice(...s.a), "eraf") + toon(b.slice(...s.b), "erbij"); tot = Math.min(b.length, s.b[1] + 1); uit += toon(b.slice(s.b[1], tot), ""); }
    return uit && tot < b.length ? `${uit}<div class="wiki-sprong" aria-hidden="true">⋯</div>` : uit;
  }
  async function versies(p, zet) {
    let r; try { r = await api(`/api/wiki/paginas/${p.id}/versies`); } catch (err) { return melding(zin(err)); } let blad = 0; const opties = { bijlagen: p.bijlagen, ding: (a) => p.dingen[a] };
    const wie = (l) => (l.length ? `Geschreven door ${noem(l)}` : ""), lijst = () => {
      const max = Math.ceil(r.items.length / PER_KEER); open(`${kop("Eerdere versies")}<ul class="files-acts"><li><span class="meer-row nu">${icoon("vink")}<span class="grow">Zoals het nu is<small>${esc([moment(r.nu.op), wie(r.nu.door)].filter(Boolean).join(" · "))}</small></span></span></li>
        ${r.items.slice(blad * PER_KEER, (blad + 1) * PER_KEER).map((v) => rij(v.id, "klok", moment(v.op), wie(v.door))).join("")}</ul>${max > 1 ? `<div class="files-pager"><button type="button" class="ghost" data-blad="-1" ${blad ? "" : "disabled"}>Vorige</button><span class="muted">${blad + 1} van ${max}</span><button type="button" class="ghost" data-blad="1" ${blad < max - 1 ? "" : "disabled"}>Volgende</button></div>` : ""}
        <p class="muted">${r.items.length ? `Eerdere versies blijven ${r.dagen} dagen bewaard.` : `Zodra iemand hier later iets verandert, staat hoe het was hier ${r.dagen} dagen.`}${r.gedeeldVanaf ? " Je ziet wat er sinds het delen met jou veranderde." : ""}</p><p class="error" role="alert"></p>`);
      $("ul").onclick = (e) => { const k = e.target.closest("[data-doe]"); if (k) void doe(k, () => versie(Number(k.dataset.doe))); }; for (const k of $$("[data-blad]")) k.onclick = () => { blad += Number(k.dataset.blad); lijst(); };
    };
    async function versie(id) {
      const v = await api(`/api/wiki/paginas/${p.id}/versies/${id}`), wat = anders(v.tekst, v.na.tekst, opties); let verschillen = !!wat;
      const toon = () => {
        open(`${kop(moment(v.op), true)}${wat ? `<div class="ds-chips wiki-hoe" data-geen-icoon><button type="button" data-hoe="1" aria-pressed="${verschillen}">Wat er daarna veranderde</button><button type="button" data-hoe="" aria-pressed="${!verschillen}">Hoe het was</button></div>` : ""}
          <div class="wiki-oud wiki-lees" tabindex="0">${verschillen ? `${v.titel !== v.na.titel ? `<div class="wiki-anders eraf"><b>${esc(v.titel)}</b></div><div class="wiki-anders erbij"><b>${esc(v.na.titel)}</b></div>` : ""}${wat}` : `<h2>${esc(v.titel)}</h2>${lees(v.tekst, opties)}`}</div>${verschillen ? '<p class="muted wiki-sleutel"><i class="eraf"></i>Ging eraf <i class="erbij"></i>Kwam erbij</p>' : ""}
          <p class="error" role="alert"></p><div class="row"><span class="grow"></span>${zet ? '<button type="button" class="primary" data-zet data-geen-icoon>Deze versie terugzetten</button>' : ""}</div>`, lijst);
        const h = $(".wiki-hoe"); if (h) h.onclick = (e) => { const k = e.target.closest("[data-hoe]"); if (k) { verschillen = !!k.dataset.hoe; toon(); } };
        const z = $("[data-zet]"); if (z) z.onclick = () => doe(z, async () => { await zet(id); dlg.close(); });
      };
      toon();
    }
    lijst();
  }

  return { dlg, open, kop, rij, voet, doe, formulier, knoppen, mis, zin, nieuw, nieuweRuimte, ruimte, plaats, labels, versies, $ };
}
