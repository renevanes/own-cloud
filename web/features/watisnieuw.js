import { haal, lees, zet } from "/shared/lade.js";
import { nieuwer } from "/shared/versie.js";

/**
 * Na een update: één keer een korte lijst bovenaan Instellingen. Een tik opent Wat is er nieuw. Weg tikt hem weg.
 * Bij de eerste keer op dit apparaat komt er niets: dan is alles nieuw. Alleen reparaties komen ook niet in de lijst.
 * Wat je al zag, blijft op dit apparaat (lade).
 * Een zin met een plek krijgt een knop naar die plek, en in het menu staat nieuw langs de hele weg.
 * Alleen als jij die plek mag openen. Een zin zonder plek, en een oude versie zonder plek, krijgen geen merk.
 * Wegtikken van de lijst haalt de merken niet weg. Hoelang een merk blijft, en uitzetten, komen later.
 */
const NAAM = "watnieuw.gezien", MERK = "watnieuw.merken", PAAR = 2, STIL = /^kleine verbeteringen en reparaties\.?$/i;
const nieuwerDan = (lijst, van, tot) => lijst.filter((v) => nieuwer(v.versie, van) && !nieuwer(v.versie, tot));
const kaal = (v) => /^\d+(\.\d+)*/.exec(v ?? "")?.[0] ?? v;
const SCHERM = /^#[A-Za-z0-9][A-Za-z0-9/_.-]{0,78}$/;

function maak({ api, esc, me }, delen) {
  const phone = window.EigenPhone ?? null, begin = document.querySelector('.settings-sec[data-sec="begin"]');
  let stand = null, bezig = null, plekken = [];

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

  /** Zinnen van deze versies, met de plek die bij die zin hoort. Een reparatie telt niet mee. */
  function zinnenVan(versies) {
    const uit = [];
    for (const v of versies) for (const [i, r] of (v.regels ?? []).entries()) {
      const zin = String(r).trim();
      if (!zin || STIL.test(zin)) continue;
      const plek = Array.isArray(v.plek) ? v.plek[i] : null;
      uit.push({ zin, plek: typeof plek === "string" && SCHERM.test(plek) ? plek : null });
    }
    return uit;
  }

  /** Waar deze plek is, en hoe hij heet, als jij hem mag openen. Anders niets. */
  function waar(plek) {
    if (!plek || !me()) return null;
    const inst = /^#instellingen\/([A-Za-z0-9_-]+)$/.exec(plek);
    if (inst) {
      const doel = delen.menu.doel(inst[1]);
      return doel ? { naam: doel.naam, href: doel.href, sec: inst[1] } : null;
    }
    const naam = /^#([A-Za-z0-9_-]+)$/.exec(plek)?.[1];
    if (!naam) return null;
    const knop = document.querySelector(`.tabs [data-tab="${naam}"]`);
    if (knop && !knop.hidden) return { naam: knop.querySelector("span")?.textContent?.trim() || naam, href: plek, tab: naam };
    const doel = delen.menu.doel(naam);
    return doel ? { naam: doel.naam, href: doel.href, sec: naam } : null;
  }

  function onthoud(versies) {
    const gezien = new Set(), uit = [];
    for (const z of zinnenVan(versies)) {
      if (!z.plek || gezien.has(z.plek)) continue;
      const doel = waar(z.plek);
      if (!doel) continue;
      gezien.add(z.plek);
      uit.push({ ...z, ...doel });
    }
    plekken = uit;
  }

  function bouw(gezien, nu, lijst, a) {
    const cloudNieuw = !!(nu.cloud && gezien.cloud && nieuwer(nu.cloud, gezien.cloud));
    const appNieuw = !!(nu.app && gezien.app && nieuwer(nu.app, gezien.app));
    if (!cloudNieuw && !appNieuw) return null;
    const cloudRegels = cloudNieuw ? zinnenVan(nieuwerDan(lijst, gezien.cloud, nu.cloud)) : [];
    const appBron = a?.log.length ? a.log : lijst;
    const appRegels = appNieuw ? zinnenVan(nieuwerDan(appBron, gezien.app, nu.app)) : [];
    const uniek = (zinnen) => { const al = new Set(); return zinnen.filter((z) => !al.has(z.zin) && al.add(z.zin)); };
    const cloud = uniek(cloudRegels), appZinnen = uniek(appRegels).filter((z) => !cloud.some((c) => c.zin === z.zin));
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
      if (s.cloud.length) uit.push({ kop: `Je cloud, versie ${kaal(s.nu.cloud)}`, ...s.cloud[0] });
      if (s.app.length) uit.push({ kop: `De app, versie ${kaal(s.nu.app)}`, ...s.app[0] });
      for (const z of [...s.cloud.slice(1), ...s.app.slice(1)]) { if (uit.length >= PAAR) break; uit.push(z); }
      return uit.slice(0, PAAR);
    }
    return [...s.cloud, ...s.app].slice(0, PAAR);
  }

  function knoppen(rijen) {
    const al = new Set(), uit = [];
    for (const r of rijen) {
      const doel = r.plek && waar(r.plek);
      if (!doel || al.has(doel.href)) continue;
      al.add(doel.href);
      uit.push(`<a class="btn primary" href="${esc(doel.href)}">${esc("Naar {0}".replace("{0}", doel.naam))}</a>`);
    }
    return uit.length ? `<div class="wn-kort-knoppen">${uit.join("")}</div>` : "";
  }

  function teken() {
    if (!begin) return;
    let vak = begin.querySelector("[data-wn-kort]");
    if (!stand) { vak?.remove(); return; }
    if (!vak) { vak = document.createElement("div"); vak.dataset.wnKort = ""; vak.className = "wn-kort"; begin.querySelector("h2")?.after(vak); }
    const rijen = zinnen(stand);
    vak.innerHTML = `<a class="wn-kort-tik" href="#instellingen/watnieuw"><h3 data-teken="ster">${esc(kop(stand))}</h3>
      <ul>${rijen.map((r) => `<li>${r.kop ? `<small>${esc(r.kop)}</small>` : ""}${esc(r.zin)}</li>`).join("")}</ul></a>
      ${knoppen(rijen)}
      <button type="button" class="ghost" data-wn-weg>Weg</button>`;
  }

  function wijs() {
    delen.menu.bij();
    for (const knop of document.querySelectorAll(".tabs [data-tab]")) {
      const aan = plekken.some((p) => p.tab === knop.dataset.tab);
      knop.classList.toggle("wn-wijs-tab", aan);
      const oud = knop.querySelector("[data-wn-wijs]");
      if (aan && !oud) knop.insertAdjacentHTML("beforeend", `<i class="wn-wijs" data-wn-wijs>nieuw</i>`);
      if (!aan) oud?.remove();
    }
  }

  async function kijk() {
    if (bezig) return bezig;
    bezig = (async () => {
      await haal(NAAM); await haal(MERK);
      let gezien = lees(NAAM), gemerkt = lees(MERK);
      const nu = nuVan();
      if (!nu.cloud && !nu.app) return;
      if (!gezien) {
        zet(NAAM, nu);
        if (!gemerkt) zet(MERK, nu);
        stand = null; plekken = []; teken(); wijs(); return;
      }
      // Wie de app al gebruikte, krijgt de merken van wat er sinds de vorige keer bij kwam. Een eerste keer niet: dan is alles nieuw.
      if (!gemerkt) { gemerkt = gezien; zet(MERK, gezien); }
      const bij = { cloud: nu.cloud ?? gezien.cloud ?? null, app: nu.app ?? gezien.app ?? null };
      const merkBij = { cloud: nu.cloud ?? gemerkt.cloud ?? null, app: nu.app ?? gemerkt.app ?? null };
      const cloudNieuw = !!(bij.cloud && gezien.cloud && nieuwer(bij.cloud, gezien.cloud));
      const appNieuw = !!(bij.app && gezien.app && nieuwer(bij.app, gezien.app));
      const merkCloud = !!(merkBij.cloud && gemerkt.cloud && nieuwer(merkBij.cloud, gemerkt.cloud));
      const merkApp = !!(merkBij.app && gemerkt.app && nieuwer(merkBij.app, gemerkt.app));
      if (!cloudNieuw && !appNieuw && !merkCloud && !merkApp) {
        if (!zelfde(bij, gezien)) zet(NAAM, bij);
        if (gemerkt && !zelfde(merkBij, gemerkt)) zet(MERK, merkBij);
        stand = null; plekken = []; teken(); wijs(); return;
      }
      try {
        const { lijst, app: a } = await haalLijst();
        if (cloudNieuw || appNieuw) {
          stand = bouw(gezien, bij, lijst, a);
          if (!stand) zet(NAAM, bij);
        } else stand = null;
        if (merkCloud || merkApp) {
          const bron = a?.log.length ? [...a.log, ...lijst.filter((v) => !a.log.some((x) => x.versie === v.versie))] : lijst;
          const nieuw = [
            ...(merkCloud ? nieuwerDan(lijst, gemerkt.cloud, merkBij.cloud) : []),
            ...(merkApp ? nieuwerDan(bron, gemerkt.app, merkBij.app) : []),
          ];
          onthoud(nieuw);
        } else plekken = [];
      } catch { stand = null; plekken = []; }
      teken(); wijs();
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

  /** Of deze menuregel op de weg ligt naar een nieuwe plek die jij mag openen. */
  function merk(sec) {
    if (!sec || !plekken.length) return false;
    return plekken.some((p) => p.sec === sec || (p.sec && delen.menu.weg(p.sec).includes(`instellingen/${sec}`)));
  }

  return { kijk, toon: async () => { await kijk(); teken(); wijs(); }, merk };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (d, naam) => { if (naam === "begin") return d.toon(); } };
