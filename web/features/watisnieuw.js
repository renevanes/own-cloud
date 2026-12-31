import { haal, lees, zet } from "/shared/lade.js";
import { nieuwer } from "/shared/versie.js";

/**
 * Na een update: één keer een korte lijst bovenaan Instellingen. Een tik opent Wat is er nieuw. Weg tikt hem weg.
 * Bij de eerste keer op dit apparaat komt er niets: dan is alles nieuw. Alleen reparaties komen ook niet in de lijst.
 * Wat je al zag, blijft op dit apparaat (lade). Merken in het menu komen later.
 */
const NAAM = "watnieuw.gezien", PAAR = 2, STIL = /^kleine verbeteringen en reparaties\.?$/i;
const zichtbaar = (regels) => (regels ?? []).map((r) => String(r).trim()).filter((r) => r && !STIL.test(r));
const nieuwerDan = (lijst, van, tot) => lijst.filter((v) => nieuwer(v.versie, van) && !nieuwer(v.versie, tot));
const kaal = (v) => /^\d+(\.\d+)*/.exec(v ?? "")?.[0] ?? v;

function maak({ api, esc }, delen) {
  const phone = window.EigenPhone ?? null, begin = document.querySelector('.settings-sec[data-sec="begin"]');
  let stand = null, bezig = null;

  function app() {
    if (!phone) return null;
    try {
      const i = JSON.parse(phone.info() ?? "null"), v = typeof phone.versies === "function" ? JSON.parse(phone.versies() ?? "null") : null;
      const log = [...(v?.app ?? [])].map((x) => ({ versie: x.version, regels: x.changes ?? [], ...(Array.isArray(x.plek) ? { plek: x.plek } : {}) }));
      return i?.version ? { versie: i.version, log } : null;
    } catch { return null; }
  }
  const nuVan = () => ({ cloud: delen.bijwerken.nu() ?? null, app: app()?.versie ?? null });
  const zelfde = (a, b) => (a?.cloud ?? null) === (b?.cloud ?? null) && (a?.app ?? null) === (b?.app ?? null);

  async function haalLijst() {
    const a = app();
    let lijst = [], weg = false;
    try { lijst = (await api("/api/watnieuw?aantal=60")).lijst ?? []; } catch { weg = true; }
    if (a?.log.length) {
      const bekend = new Set(lijst.map((v) => v.versie));
      lijst = [...a.log.filter((v) => v.versie && !bekend.has(v.versie)), ...lijst];
    }
    if (weg && !lijst.length) throw new Error("weg");
    return { lijst, app: a };
  }

  function bouw(gezien, nu, lijst, a) {
    const cloudNieuw = !!(nu.cloud && gezien.cloud && nieuwer(nu.cloud, gezien.cloud));
    const appNieuw = !!(nu.app && gezien.app && nieuwer(nu.app, gezien.app));
    if (!cloudNieuw && !appNieuw) return null;
    const cloudRegels = cloudNieuw ? nieuwerDan(lijst, gezien.cloud, nu.cloud).flatMap((v) => zichtbaar(v.regels)) : [];
    const appBron = a?.log.length ? a.log : lijst;
    const appRegels = appNieuw ? nieuwerDan(appBron, gezien.app, nu.app).flatMap((v) => zichtbaar(v.regels)) : [];
    const uniek = (zinnen) => [...new Set(zinnen)];
    const cloud = uniek(cloudRegels), appZinnen = uniek(appRegels).filter((z) => !cloud.includes(z));
    if (!cloud.length && !appZinnen.length) return null;
    return { nu, cloudNieuw, appNieuw, cloud, app: appZinnen };
  }

  function kop(s) {
    if (s.cloudNieuw && s.appNieuw && s.nu.cloud === s.nu.app) return `Wat is nieuw in ${kaal(s.nu.cloud)}`;
    if (s.cloudNieuw && s.appNieuw) return "Wat is nieuw";
    if (s.appNieuw) return `Wat is nieuw in de app, versie ${kaal(s.nu.app)}`;
    return `Wat is nieuw in je cloud, versie ${kaal(s.nu.cloud)}`;
  }
  function zinnen(s) {
    if (s.cloudNieuw && s.appNieuw && s.nu.cloud !== s.nu.app) {
      const uit = [];
      if (s.cloud.length) uit.push({ kop: `Je cloud, versie ${kaal(s.nu.cloud)}`, zin: s.cloud[0] });
      if (s.app.length) uit.push({ kop: `De app, versie ${kaal(s.nu.app)}`, zin: s.app[0] });
      for (const zin of [...s.cloud.slice(1), ...s.app.slice(1)]) { if (uit.length >= PAAR) break; uit.push({ zin }); }
      return uit.slice(0, PAAR);
    }
    return [...s.cloud, ...s.app].slice(0, PAAR).map((zin) => ({ zin }));
  }

  function teken() {
    if (!begin) return;
    let vak = begin.querySelector("[data-wn-kort]");
    if (!stand) { vak?.remove(); return; }
    if (!vak) { vak = document.createElement("div"); vak.dataset.wnKort = ""; vak.className = "wn-kort"; begin.querySelector("h2")?.after(vak); }
    const rijen = zinnen(stand);
    vak.innerHTML = `<a class="wn-kort-tik" href="#instellingen/watnieuw"><h3 data-teken="ster">${esc(kop(stand))}</h3>
      <ul>${rijen.map((r) => `<li>${r.kop ? `<small>${esc(r.kop)}</small>` : ""}${esc(r.zin)}</li>`).join("")}</ul></a>
      <button type="button" class="ghost" data-wn-weg>Weg</button>`;
  }

  async function kijk() {
    if (bezig) return bezig;
    bezig = (async () => {
      await haal(NAAM);
      const gezien = lees(NAAM), nu = nuVan();
      if (!nu.cloud && !nu.app) return;
      if (!gezien) { zet(NAAM, nu); stand = null; teken(); return; }
      const bij = { cloud: nu.cloud ?? gezien.cloud ?? null, app: nu.app ?? gezien.app ?? null };
      const cloudNieuw = !!(bij.cloud && gezien.cloud && nieuwer(bij.cloud, gezien.cloud));
      const appNieuw = !!(bij.app && gezien.app && nieuwer(bij.app, gezien.app));
      if (!cloudNieuw && !appNieuw) { if (!zelfde(bij, gezien)) zet(NAAM, bij); stand = null; teken(); return; }
      try {
        const { lijst, app: a } = await haalLijst();
        stand = bouw(gezien, bij, lijst, a);
        if (!stand) zet(NAAM, bij);
      } catch { stand = null; }
      teken();
    })().finally(() => { bezig = null; });
    return bezig;
  }

  async function weg() {
    const nu = stand?.nu ?? nuVan();
    if (nu.cloud || nu.app) zet(NAAM, nu);
    stand = null; teken();
  }

  begin?.addEventListener("click", (e) => {
    if (e.target.closest("[data-wn-weg]")) { e.preventDefault(); void weg(); return; }
    if (e.target.closest("[data-wn-kort] a")) void weg();
  });

  return { kijk, toon: async () => { await kijk(); teken(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "begin") return d.toon(); } };
