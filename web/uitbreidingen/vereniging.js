import { icoon } from "/shared/iconen.js";
import { deelScherm, leeg } from "/shared/deelscherm.js";
import { schermHoogte } from "/shared/schermhoogte.js";
import { maakBestuur } from "./vereniging/bestuur.js";
import { maakContributie } from "./vereniging/contributie.js";
import { maakInstellen } from "./vereniging/instellen.js";
import { maakLeden, ZEEF } from "./vereniging/leden.js";
import { maakOverzicht } from "./vereniging/overzicht.js";

export const onderdeel = { maak: createVereniging, stijl: true };

/** Vereniging (src/vereniging). Adressen: #deel/vereniging (overzicht), /leden, /leden/<id>, /leden/nieuw, /contributie (…/<ronde>, /laat, /bank en /incasso), /bestuur en /instellen. */
export function createVereniging(kit) {
  const { root, api, esc, melding, delen, me } = kit, TABS = [["", "Overzicht"], ["leden", "Leden"], ["contributie", "Contributie"], ["bestuur", "Bestuur"]];
  const st = { sub: "", v: null, alles: null, zichtbaar: false }; let beurt = 0;
  const ds = deelScherm(kit, { id: "vereniging", titel: "Vereniging", delen: TABS, tandwiel: () => ds.ga("instellen") }), { $, vak, dlg, ga } = ds;
  /** Een vraag aan de cloud. Bij lezen gaat de open vereniging vanzelf mee. */
  const lees = (pad, vraag = {}) => api(`/api/vereniging${pad}?${new URLSearchParams({ v: st.v?.id ?? "", ...vraag })}`), zet = (pad, method, body) => api(`/api/vereniging${pad}`, { method, body });
  $(".ds-tandwiel").insertAdjacentHTML("beforebegin", `<button type="button" class="ghost icoonknop vg-erbij" aria-label="Lid erbij">${icoon("persoon-erbij")}</button>`); $(".vg-erbij").onclick = () => (st.sub.startsWith("contributie") ? probeer(delenVan.contributie.doe.innen) : ga("leden/nieuw"));
  const probeer = async (doe) => { try { return await doe(); } catch (e) { melding(e.message); } };
  const ctx = {
    ds, st, api, lees, zet, esc, me, melding, delen, dlg, ga, vak, $, probeer,
    mag: (wat) => !!st.v?.mag.includes(wat),
    knop: (doe, ic, tekst, klas = "ghost", meer = "") => `<button type="button" class="${klas}" data-doe="${doe}" ${meer}>${icoon(ic)}${tekst}</button>`,
    /** Een regel om op te tikken: naar een ander scherm (href) of iets doen (data-doe). */
    regel: (naar, ic, naam, klein, extra = "") => `<li>${naar.startsWith("#") ? `<a class="meer-row" href="${naar}">` : `<button type="button" class="meer-row" data-doe="${naar}" ${extra}>`}<span class="tegel">${icoon(ic)}</span><span class="grow">${naam}${klein ? `<small>${klein}</small>` : ""}</span>${icoon("rechts", "chev")}${naar.startsWith("#") ? "</a>" : "</button>"}</li>`,
    teken: (o) => teken(o), vervang: (sub) => { history.replaceState(history.state, "", `#deel/vereniging/${sub}`); return show(sub); },
    /** Onderaan een venster: een knop die iets weghaalt, met eerst de vraag of je het zeker weet. */
    weg(tekst, zeker, doe) {
      const b = document.createElement("button"); b.type = "button"; b.className = "ghost danger"; b.innerHTML = `${icoon("prullenbak")}${tekst}`; let vraagt = false;
      b.onclick = async () => { if (!vraagt) { vraagt = true; b.innerHTML = `${icoon("prullenbak")}${zeker}`; return; } b.disabled = true; try { await doe(); dlg.close(); await teken(); } catch (e) { b.disabled = false; dlg.querySelector(".error").textContent = e.message; } };
      dlg.querySelector(".row").prepend(b);
    },
  };
  const delenVan = { overzicht: maakOverzicht(ctx), leden: maakLeden(ctx), contributie: maakContributie(ctx), bestuur: maakBestuur(ctx), instellen: maakInstellen(ctx) };

  const ziet = () => ({ "": true, leden: ctx.mag("leden-zien"), contributie: ctx.mag("geld-zien"), bestuur: !!st.v });
  function tabs() { const z = ziet(); for (const a of root.querySelectorAll(".ds-delen a")) a.hidden = !z[a.dataset.deel]; if (!st.v) $(".ds-delen").hidden = true; }
  /** `stil`: er veranderde iets in de cloud. Wie aan het typen is of een venster open heeft, houdt wat hij ziet. */
  async function teken({ stil = false } = {}) {
    if (stil && (dlg.open || $("form[data-houd]") || document.activeElement?.closest?.(".vg-zeef"))) return false;
    const mij = ++beurt, [deel, ding] = st.sub.split("/"), diep = (!!ding && !ZEEF.some(([a]) => a === ding)) || deel === "instellen", plek = vak.closest("main")?.scrollTop ?? 0; let html, titel = "Vereniging", mis = false;
    try {
      const alles = await api(`/api/vereniging${st.v ? `?v=${st.v.id}` : ""}`); if (mij !== beurt) return; st.alles = alles; st.v = alles.deze;
      const welk = !st.v ? "overzicht" : deel === "" ? "overzicht" : deel; html = await (delenVan[welk] ?? delenVan.overzicht).html(ding); titel = delenVan[welk]?.titel?.(ding) ?? (st.v?.naam || titel);
    } catch (e) { mis = true; html = leeg("fout", esc(navigator.onLine ? e.message : "Geen verbinding. Probeer het straks opnieuw.")); }
    if (mij !== beurt) return;
    ds.kop(diep ? "" : deel, titel, diep); if (!diep && !mis) tabs(); const erbij = $(".vg-erbij"), innen = deel === "contributie"; erbij.hidden = diep || !(innen ? ctx.mag("geld") : deel === "leden" && ctx.mag("leden")); erbij.setAttribute("aria-label", innen ? "Contributie innen" : "Lid erbij"); if (erbij.dataset.wat !== deel) { erbij.dataset.wat = deel; erbij.innerHTML = icoon(innen ? "plus" : "persoon-erbij"); } root.classList.toggle("vg-diep", diep);
    vak.innerHTML = html; delenVan[deel || "overzicht"]?.klaar?.(ding); if (stil && vak.closest("main")) vak.closest("main").scrollTop = plek;
  }
  vak.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-doe],[data-blad]"); if (!b) return; if (b.dataset.blad) { ds.blad += Number(b.dataset.blad); return teken(); }
    const doe = Object.values(delenVan).map((d) => d.doe?.[b.dataset.doe]).find(Boolean); b.disabled = true; await probeer(() => doe?.(b.dataset, b)); if (b.isConnected) b.disabled = false;
  });
  for (const soort of ["input", "change", "submit"]) vak.addEventListener(soort, (e) => { for (const d of Object.values(delenVan)) d[soort]?.(e); });
  async function show(sub = "") { if (sub !== st.sub) { ds.blad = 0; vak.innerHTML = ""; delenVan.contributie.leeg(); } st.sub = sub; await teken(); if (/\d|nieuw$|instellen/.test(sub)) document.querySelector("#tab-deel").scrollTop = 0; }
  let hoog = schermHoogte(); addEventListener("resize", () => { if (st.zichtbaar && /^(leden|contributie)/.test(st.sub) && Math.abs(schermHoogte() - hoog) > 40) { hoog = schermHoogte(); teken({ stil: true }); } });
  return { show: (sub) => { st.zichtbaar = true; return show(sub); }, leave: () => { st.zichtbaar = false; }, ververs: () => teken({ stil: true }) };
}
