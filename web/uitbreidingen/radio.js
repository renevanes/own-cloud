import { icoon } from "/shared/iconen.js";
import { chips, deelScherm, leeg, smal, vink } from "/shared/deelscherm.js";
import { beeldVak, speler } from "/shared/speler.js";
import { maakWekker } from "./radio/wekker.js";

export const onderdeel = { maak: createRadio, stijl: true };
/** [chip, land, soort] */
const SOORTEN = [["Nederland", "NL", ""], ["België", "BE", ""], ["Nieuws", "", "news"], ["Pop", "", "pop"], ["Klassiek", "", "classical"], ["Jazz", "", "jazz"], ["Rock", "", "rock"], ["Dance", "", "dance"], ["Overal", "", ""]];

/** Radio (src/luisteren/radio.ts): je favorieten als tegels, en zoeken in alle zenders. Een tik op een zender speelt hem. */
export function createRadio(kit) {
  const { api, esc, melding } = kit, sp = speler(kit), ds = deelScherm(kit, { id: "radio", titel: "Radio", delen: [["", "Mijn zenders"], ["zoeken", "Alle zenders"], ["wekker", "Wekker"]], tandwiel: () => keuzes() }), { $, root, vak, dlg } = { ...ds, root: kit.root };
  const st = { sub: "", favorieten: [], laatst: [], gevonden: [], keus: 0, zoek: "", vraag: null, titel: "", zichtbaar: false, schuif: false };
  let beurt = 0, wacht; const wekker = maakWekker(kit, ds, () => st.favorieten.concat(st.laatst.filter((z) => !favoriet(z))));
  const TERUG = "radio.terugspoelen", titels = [];

  const sleutel = (z) => "radio:" + z.url, bewaar = (z, wat) => api("/api/radio", { method: "POST", body: { bron: z.bron, naam: z.naam, url: z.url, beeld: z.beeld, site: z.site, soort: z.soort, land: z.land, ...wat } });
  const favoriet = (z) => st.favorieten.some((f) => f.url === z.url), over = (z) => (sp.speelt(sleutel(z)) && st.titel) || z.soort || z.land;

  const tegel = (z) => `<li><button type="button" class="radio-tegel${sp.speelt(sleutel(z)) ? " speelt" : ""}" data-speel="f${z.id}">${beeldVak(z.beeld, "radio", "vol")}<b>${esc(z.naam)}</b><small>${esc(over(z))}</small></button>${st.schuif ? `<span class="radio-schuif"><button type="button" class="ghost icoonknop" data-schuif="-1" data-id="${z.id}" aria-label="Naar voren">${icoon("links")}</button><button type="button" class="ghost icoonknop danger" data-ster="f${z.id}" aria-label="Uit mijn zenders">${icoon("prullenbak")}</button><button type="button" class="ghost icoonknop" data-schuif="1" data-id="${z.id}" aria-label="Naar achteren">${icoon("rechts")}</button></span>` : ""}</li>`;
  const regel = (z, wijs) => `<li><button type="button" class="file-row" data-speel="${wijs}">${beeldVak(z.beeld, "radio")}<span class="grow"><b>${esc(z.naam)}</b><small>${esc(over(z))}</small></span>${sp.speelt(sleutel(z)) ? icoon("geluid") : ""}</button><button type="button" class="ghost icoonknop" data-ster="${wijs}" aria-pressed="${favoriet(z)}" aria-label="${favoriet(z) ? "Uit mijn zenders" : "Bij mijn zenders"}">${icoon("ster", favoriet(z) ? "vol" : "")}</button></li>`;

  function mijn() {
    const laatst = st.laatst.filter((z) => !favoriet(z)).slice(0, 3);
    if (!st.favorieten.length && !laatst.length) return leeg("radio", "Kies je zenders. Een tik op de ster zet ze hier.", '<a class="btn primary" href="#deel/radio/zoeken">Zenders bekijken</a>');
    const b = ds.bladen(st.favorieten, smal() ? 3 * Math.max(1, Math.floor((innerHeight - 270 - laatst.length * 66 - (document.body.classList.contains("speelt") ? 62 : 0)) / (st.schuif ? 205 : 165))) : 60);
    return `${b.deze.length ? `<ul class="radio-tegels">${b.deze.map(tegel).join("")}</ul>${b.knoppen}` : ""}${st.favorieten.length > 1 || st.schuif ? `<div class="row-actions radio-orde"><button type="button" class="ghost" data-orde aria-pressed="${st.schuif}">${st.schuif ? "Klaar" : "Volgorde wijzigen"}</button></div>` : ""}
      ${laatst.length && !st.schuif ? `<h3 class="radio-kop">Laatst geluisterd</h3><ul class="file-list">${laatst.map((z) => regel(z, `f${z.id}`)).join("")}</ul>` : ""}`;
  }
  async function zoeken() {
    const [, land, soort] = SOORTEN[st.keus], v = new URLSearchParams(st.zoek ? { q: st.zoek } : { land, soort }).toString();
    if (st.vraag !== v) { st.gevonden = (await api(`/api/radio/zoeken?${v}`)).items; st.vraag = v; }
    const b = ds.bladen(st.gevonden, ds.past(66, 380));
    return `${st.zoek ? "" : chips("soort", SOORTEN.map(([naam], i) => [String(i), naam]), String(st.keus))}<ul class="file-list">${b.deze.map((z) => regel(z, `g${st.gevonden.indexOf(z)}`)).join("") || '<li class="files-empty">Geen zenders gevonden.</li>'}</ul>${b.knoppen}`;
  }
  async function teken(ophalen = true) {
    const mij = ++beurt; let html;
    try { if (ophalen) Object.assign(st, await api("/api/radio")); html = st.sub === "wekker" ? wekker.html() : st.sub === "zoeken" ? await zoeken() : mijn(); } catch (e) { html = leeg("fout", esc(e.message)); }
    if (mij !== beurt) return;
    ds.kop(st.sub);
    if (st.sub !== "zoeken") { vak.innerHTML = html; return; }
    if (!$(".radio-zoek")) vak.innerHTML = `<form class="radio-zoek"><input type="search" name="zoek" placeholder="Zoek een zender" aria-label="Zoek een zender" value="${esc(st.zoek)}"></form><div class="radio-uit"></div>`;
    const strook = $(".ds-chips")?.scrollLeft; $(".radio-uit").innerHTML = html; if (strook) $(".ds-chips").scrollLeft = strook;
  }

  const vind = (w) => (w[0] === "g" ? st.gevonden[w.slice(1)] : [...st.favorieten, ...st.laatst].find((z) => z.id === Number(w.slice(1))));
  async function speel(z) {
    if (sp.wissel(sleutel(z))) return;
    st.titel = ""; titels.length = 0; const band = localStorage.getItem(TERUG) !== "uit"; if (band && !z.id) z.id = (await bewaar(z, {})).id;
    sp.speel({ sleutel: sleutel(z), titel: z.naam, sub: z.soort || "Radio", beeld: z.beeld, url: z.url, live: true, band: band ? `/api/radio/${z.id}/stroom` : null, link: "deel/radio", daarna: () => null });
    const nieuw = await bewaar(z, { luister: true }); const nu = sp.nu(); if (nu?.sleutel === sleutel(z)) { nu.id = nieuw.id; watSpeelt(); }
  }
  /** De titel van wat er nu speelt, zolang je luistert. */
  async function watSpeelt() {
    const nu = sp.nu(); if (!nu?.live || !nu.id || !sp.speelt() || !nu.sleutel.startsWith("radio:")) return;
    try { const r = await api(`/api/radio/${nu.id}/nu`), b = sp.band(); if (sp.nu() !== nu) return;
      // Luister je terug, dan hoort er de titel van toen bij.
      titels.push({ op: b?.eind ?? 0, titel: r.titel }); if (titels.length > 150) titels.shift();
      const titel = b ? titels.findLast((t) => t.op <= b.plek + 15)?.titel ?? "" : r.titel;
      if (titel !== st.titel) { st.titel = titel; sp.tekst(nu.sleutel, titel || "Radio"); if (st.zichtbaar) teken(false); } } catch { /* de volgende keer */ }
  }
  setInterval(watSpeelt, 30_000);
  sp.bij(() => { if (st.zichtbaar && !dlg.open) teken(false); });

  ds.opnieuw = () => { if (st.zichtbaar) teken(false); };

  function keuzes() {
    ds.venster(`<h3>Radio</h3>${vink("terug", "Pauzeren en terugspoelen, tot een uur", localStorage.getItem(TERUG) !== "uit")}<p class="muted">Het geluid loopt dan via je cloud, en je toestel onthoudt het zolang je luistert.</p><div class="row-actions"><button type="button" class="ghost" data-eigen>${icoon("plus")}Zelf een zender toevoegen</button></div>`,
      (f) => { localStorage.setItem(TERUG, f.terug.checked ? "aan" : "uit"); });
    $("[data-eigen]", dlg).onclick = eigen;
  }
  function eigen() {
    ds.venster(`<h3>Zelf een zender toevoegen</h3><label>Naam<input name="naam" required maxlength="120"></label><label>Adres van het geluid<input name="url" type="url" required placeholder="https://"></label>`,
      async (f) => { await bewaar({ naam: f.naam.value, url: f.url.value }, { favoriet: true }); }, { daarna: () => (st.sub ? ds.ga() : teken()) });
  }
  root.addEventListener("click", async (e) => {
    const k = e.target.closest("button"); if (!k) return; const d = k.dataset;
    try {
      if (await wekker.tik(k)) { if (st.sub === "wekker") await teken(false); return; }
      if (d.speel) await speel(vind(d.speel));
      else if (d.ster) { const z = vind(d.ster), was = favoriet(z); await bewaar(z, { favoriet: !was }); await teken(); melding(was ? "Uit je zenders gehaald." : "Staat bij je zenders.", was ? async () => { await bewaar(z, { favoriet: true }); await teken(); } : null, 4000); }
      else if (d.soort) { st.keus = Number(d.soort); ds.blad = 0; await teken(false); }
      else if (d.blad) { ds.blad += Number(d.blad); await teken(false); }
      else if (d.orde !== undefined) { st.schuif = !st.schuif; await teken(false); }
      else if (d.schuif) { const ids = st.favorieten.map((z) => z.id), i = ids.indexOf(Number(d.id)), j = i + Number(d.schuif); if (j < 0 || j >= ids.length) return; [ids[i], ids[j]] = [ids[j], ids[i]]; Object.assign(st, await api("/api/radio/volgorde", { method: "PUT", body: { ids } })); await teken(false); }
    } catch (err) { melding(err.message); }
  });
  root.addEventListener("submit", (e) => { e.preventDefault(); clearTimeout(wacht); st.zoek = e.target.elements.zoek.value.trim(); ds.blad = 0; teken(false); });
  root.addEventListener("input", (e) => { if (e.target.name !== "zoek") return; clearTimeout(wacht); wacht = setTimeout(() => { st.zoek = e.target.value.trim(); ds.blad = 0; teken(false); }, 600); });

  return {
    async show(sub = "") { if (sub !== st.sub) { ds.blad = 0; vak.innerHTML = ""; } st.sub = sub; st.zichtbaar = true; await teken(); },
    leave() { st.zichtbaar = false; }, ververs: () => teken(),
  };
}
