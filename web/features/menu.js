import { icoon } from "/shared/iconen.js";
import { BINNEN } from "/shared/binnen.js";
import { hulpAdres } from "/shared/hulpadres.js";
import { magNiet } from "/shared/mag.js";
import { MENU } from "/shared/menu.js";
import { oneOpen, phoneScreen } from "./fold.js";
import { watErIs } from "./gezondheid.js";

/** Alle plekken waar een scherm of lijst in het menu staat, de vaste plek vooraan. */
const plekken = new Map(), erbij = (sec, id, r) => { const l = plekken.get(sec) ?? []; plekken.set(sec, r.ook ? [...l, { id, r }] : [{ id, r }, ...l]); };
for (const [id, m] of Object.entries(MENU)) for (const r of [...m.regels, ...(m.voet ? [m.voet] : [])]) if (r.sec || r.naar === "nodes" && !r.plek) erbij(r.sec ?? r.naar, id, r);
erbij("gezondheid", "mijncloud", {});
/** Schermen met een eigen tandwiel op het scherm zelf; twee naast elkaar zou alleen verwarren. */
const EIGEN = ["deel", "thuis", "werk"];
const TANDWIEL = Object.fromEntries(Object.entries(MENU).filter(([, m]) => m.tab).map(([id, m]) => [m.tab, id]));

/**
 * Instellingen en de lijsten daaronder. De indeling staat in shared/menu.js; hier wordt hij getekend, voor wie je bent en waar je de
 * app gebruikt. Een lijst waar voor jou niets in staat, zie je niet. Je apps staan bij Meer (meer.js).
 */
function maak({ esc, me, section, gezond, logUit, klapTelefoon }, delen) {
  const $ = (s) => document.querySelector(s), phone = window.EigenPhone ?? null, vakken = {}, koppen = {}, blokken = {};
  let fouten = 0, info = {};

  vakken.begin = $("#beginList");
  for (const [id, m] of Object.entries(MENU)) {
    if (id === "begin") continue;
    const root = section(id, m.naam); root.classList.add("menu");
    root.innerHTML = `<h2></h2><div></div><div class="menu-binnen" hidden></div><div></div>`; root.firstChild.textContent = m.naam; [, koppen[id], blokken[id], vakken[id]] = root.children;
  }
  /** De schermen die een blok in deze lijst zijn, op hun plek zetten. Dat kan pas als alle onderdelen er zijn; daarna staan ze er. */
  function zetBlokken(id) {
    if (!blokken[id]) return;
    for (const r of MENU[id].regels) {
      if (!r.binnen) continue;
      const root = $(`[data-sec="${r.sec}"]:is(.settings-sec, .binnen)`); if (!root) continue;
      if (root.classList.contains("settings-sec")) {
        root.classList.replace("settings-sec", "binnen"); let vak = root;
        if (r.binnen === "blok") {
          const smal = phoneScreen(), kop = document.createElement(smal ? "summary" : "h3"); vak = document.createElement(smal ? "details" : "div"); kop.textContent = r.naam; vak.append(kop, root);
          if (smal) { vak.className = "fold"; oneOpen([vak]); }
        }
        vak.dataset.blok = r.sec; blokken[id].append(vak); blokken[id].hidden = false; blokken[id].classList.toggle("heel", MENU[id].regels.every((x) => !x.binnen || x.binnen === "heel"));
      }
      root.hidden = false; root.closest("[data-blok]").hidden = !mag(r);
    }
  }

  const DOE = {
    uit: () => logUit(), beheer: () => phone.openConsole(), google: () => phone.openOnPhone("#google"), gmail: () => phone.openGmail(), nieuws: () => phone.whatsNew(),
    aanbieder: () => phone.openConsoleAt("#aanbieder"), abonnement: () => phone.openConsoleAt("#abonnement"), hulpvraag: () => phone.openConsoleAt("#hulpvraag"),
    vraag: () => delen.mail.open({ to: me().eigenaar.adres, subject: "Vraag over onze cloud" }),
    dienst: () => (info.dienstOwn ? phone.openConsoleAt("#aanbieder") : phone.openDienst(info.dienst)),
    andere: () => { location.href = "https://appassets.androidplatform.net/start.html#keuzes"; },
    // Net als op het startscherm: wie nog geen Beheer heeft, begint meteen bij de eerste stap.
    starten: () => ((!info.console || info.dienstOnly) && phone.openConsoleAt ? phone.openConsoleAt("#jij") : phone.openConsole()),
  };
  const NODIG = { beheer: "openConsole", google: "openOnPhone", gmail: "openGmail", nieuws: "whatsNew", aanbieder: "openConsoleAt", abonnement: "openConsoleAt", hulpvraag: "openConsoleAt", starten: "openConsole" };
  const ALS = {
    eigenaar: () => !!me()?.owner, lid: () => !me()?.owner, kosten: () => !!me()?.costs, logboek: () => !!me()?.logboek, gasten: () => !!me()?.gasten, klant: () => !!me()?.klant && !!info.console, app: () => !!phone, browser: () => !phone,
    noodhulp: () => !!me()?.noodhulp,
    groep: () => !!me()?.groepen?.length,
    kinderen: () => !!me()?.kinderen,
    vertrek: () => !!me()?.vertrek, veiligwerken: () => !!me()?.veiligwerken,
    gevraagd: () => !!me()?.eigenaarGevraagd,
    regels: () => !!me()?.regels,
    overgezet: () => !!me()?.overgezet,
    bedrijf: () => !!me()?.bedrijf,
    cluster: () => !$('[data-tab="nodes"]').hidden, aanbieder: () => !!(info.dienstOwn ? phone?.openConsoleAt : info.dienst && phone?.openDienst),
  };
  /** "deel-klanten": alleen als dat onderdeel aan staat in deze cloud (src/gebruik). */
  const geldt = (a) => (a.startsWith("deel-") ? !!me()?.onderdelen?.includes(a.slice(5)) : ALS[a]());
  const mag = (r) => (r.als ?? []).every(geldt) && !(r.recht && magNiet(me(), r.recht)) && !magNiet(me(), `app-${r.naar}`) && (!NODIG[r.doe] || typeof phone?.[NODIG[r.doe]] === "function")
    && (!r.sec || (MENU[r.sec] ? magLijst(r.sec) : !!$(`[data-sec="${r.sec}"]:is(.settings-sec, .binnen)`)));
  const magLijst = (id) => !magNiet(me(), `app-${MENU[id].tab}`) && (MENU[id].als ?? []).every(geldt) && MENU[id].regels.some(mag);

  /** De eerste plek waar jij langs kunt komen: een gezinslid niet langs iets van de eigenaar. */
  const open = (x) => me()?.owner || !(x.als ?? []).includes("eigenaar");
  const voorMij = (sec) => plekken.get(sec)?.find(({ id, r }) => open(r) && open(MENU[id]) && (!plekken.has(id) || voorMij(id)));

  const stand = () => {
    const sm = gezond()?.summary;
    return { cls: !sm ? "" : sm.fail ? "fail" : sm.warn ? "warn" : "ok", tekst: !sm ? "Bezig met controleren…" : sm.fail ? (sm.fail === 1 ? "Er is één probleem" : `Er zijn ${sm.fail} problemen`) : sm.warn ? watErIs(sm) : "Alles werkt goed" };
  };
  /** In de instellingen van een app staat dit onderaan en kort: daar kom je voor iets anders. */
  function status(kort) {
    const { cls, tekst } = stand(), mis = (gezond()?.checks ?? []).filter((c) => c.status === "fail" || c.status === "warn").map((c) => c.title);
    return `<a class="meer-status ${cls}" href="#instellingen/gezondheid"><i></i><span class="grow"><b>${esc(tekst)}</b>${kort ? "" : `<small>${esc(mis.length && mis.length < 3 ? mis.join(", ") : "Mail, agenda, foto's, bestanden, back-ups en servers")}</small>`}</span>${icoon("rechts", "chev")}</a>`;
  }
  function rij(r, id, i) {
    const uitnodigingen = r.sec === "delen" ? delen.gezin.invites() : 0, nieuw = r.sec === "fouten" || r.sec === "hulp" ? fouten : 0;
    const waarde = uitnodigingen ? `${uitnodigingen} nieuw` : nieuw ? `${nieuw} nieuw` : "", sub = r.sec === "mijncloud" ? stand().tekst : r.sub;
    const in_ = `<span class="tegel">${icoon(r.icoon)}</span><span class="grow">${esc(r.naam)}${sub ? `<small>${esc(sub)}</small>` : ""}</span>${waarde ? `<span class="val${nieuw ? " nieuw" : ""}">${esc(waarde)}</span>` : ""}${icoon("rechts", "chev")}`;
    const plaats = `data-regel="${id}.${i}"`;
    if (r.doe === "uitleg") return `<li><a class="meer-row" href="${hulpAdres("")}" target="_blank" rel="noopener noreferrer">${in_}</a></li>`; // de openbare site, buiten de app
    return `<li>${r.doe ? `<button type="button" class="meer-row" ${plaats}>${in_}</button>` : `<a class="meer-row" href="#${r.sec ? `instellingen/${r.sec}` : r.naar}" ${plaats}>${in_}</a>`}</li>`;
  }
  /** Eén blokje met regels, of een paar onder elkaar als een regel met `kaart` een nieuw begint. */
  function lijst(id) {
    const kaarten = [""]; MENU[id].regels.forEach((r, i) => { if (r.kaart) kaarten.push(""); if (!r.binnen && mag(r)) kaarten[kaarten.length - 1] += rij(r, id, i); });
    return kaarten.filter(Boolean).map((b) => `<ul class="meer-group">${b}</ul>`).join("");
  }

  function teken(id) {
    if (!vakken[id]) return;
    try { info = JSON.parse(phone?.info?.() ?? "null") ?? {}; } catch { info = {}; }
    const m = MENU[id], naam = me()?.name || me()?.address || "", mis = (id === "begin" || m.tab) && me()?.owner && ["fail", "warn"].includes(stand().cls);
    const kop = `${id === "begin" ? `${delen.wissel.kan() ? `<button type="button" class="meer-me" data-wissel>` : `<a class="meer-me" href="#instellingen/ik">`}<span class="avatar">${esc((naam || "?").slice(0, 1).toUpperCase())}</span><span class="grow"><b>${esc(naam)}</b><small>${esc(delen.wissel.onder())}</small></span>${icoon("rechts", "chev")}${delen.wissel.kan() ? "</button>" : "</a>"}` : ""}
      ${(mis && !m.tab) || m.stand ? status() : ""}
      ${m.uitleg ? `<p class="muted menu-uitleg">${esc(m.uitleg)}</p>` : ""}`;
    const onder = `${lijst(id)}
      ${m.voet ? `<a class="menu-voet" href="#instellingen/${m.voet.sec}">${esc(m.voet.naam)}</a>` : ""}
      ${mis && m.tab ? status(true) : ""}
      ${m.tab ? `<a class="menu-voet" href="#instellingen">Alle instellingen</a>` : ""}`;
    if (!koppen[id]) vakken[id].innerHTML = kop + onder; else { koppen[id].innerHTML = kop.trim(); vakken[id].innerHTML = onder; zetBlokken(id); }
  }
  /** Opnieuw tekenen als er iets verandert terwijl je ernaar kijkt. */
  const bij = () => { const id = $(".settings-sec:not([hidden])")?.dataset.sec; if (!$("#tab-instellingen").hidden && vakken[id]) teken(id); };

  $("#tab-instellingen").addEventListener("click", (e) => {
    if (e.target.closest("[data-wissel]")) return delen.wissel.open();
    // Een link naar een ander blok op dit scherm, terwijl dat al het adres is: dan verandert het adres niet en doen we het hier.
    const link = e.target.closest('a[href^="#instellingen/"]'), blok = link?.hash === location.hash ? link.hash.split("/")[1] : ""; if (BINNEN.has(blok)) return menu.openBlok(blok);
    const el = e.target.closest("[data-regel]"); if (!el) return;
    const [id, i] = el.dataset.regel.split("."), r = MENU[id].regels[i];
    if (r.doe) return DOE[r.doe]();
    if (r.deel) klapTelefoon(r.deel);
    // De knop bestaat al, maar het scherm eromheen moet eerst te zien zijn.
    if (r.klik) setTimeout(() => $(r.klik)?.click(), 60);
    if (r.plek) setTimeout(() => $(r.plek)?.scrollIntoView({ block: "center" }), 400);
  });

  // Het tandwiel: in de kop op de telefoon, en op de computer bij de knoppen van het scherm zelf.
  const kop = $("#kopTandwiel");
  for (const [tab, waar, smal] of [["mail", ".side-tools"], ["agenda", "#calList"], ["fotos", ".photo-filters"], ["bestanden", ".files-tools:has(#filesSearch)"], ["taken", "#tab-taken > .files-head"], ["notities", "#tab-notities .files-head", true]]) {
    const a = document.createElement("a"); a.className = "btn ghost tandwiel"; a.href = `#instellingen/${TANDWIEL[tab]}`; a.innerHTML = `${icoon("instellingen")}${smal ? "" : "Instellingen"}`; if (smal) { a.classList.add("icoonknop"); a.setAttribute("aria-label", "Instellingen"); }
    const doel = $(waar); if (tab === "agenda") doel.after(a); else if (tab === "mail") doel.querySelector("small").before(a); else doel.append(a);
  }

  /** De lijst waar een scherm in staat, als adres. */
  const boven = (sec) => { const id = voorMij(sec)?.id ?? "begin"; return MENU[sec]?.tab ?? (id === "begin" ? "instellingen" : `instellingen/${id}`); };

  const menu = {
    teken, bij, boven, zetBlokken,
    /** Het adres van een blok: dat blok open, of het eerste kopje ervan. */
    openBlok(sec) {
      const vak = $(`[data-blok="${sec}"]`); if (!vak || BINNEN.get(sec).r.binnen === "heel") return;
      const d = vak.matches("details") ? vak : vak.querySelector(":scope > details.fold[open]") ?? vak.querySelector(":scope > details.fold");
      // Eerst de rest dicht: anders sluit het blok dat nog open stond straks dit blok (zijn seintje komt later).
      for (const o of vak.closest(".settings-sec").querySelectorAll("details.fold[open]")) if (o !== d && !o.contains(d)) o.open = false;
      if (d) d.open = true;
      (d ?? vak.querySelector("h3") ?? vak).scrollIntoView({ block: d ? "nearest" : "start" });
    },
    /** Hetzelfde, en nog een keer als alles op het scherm er staat (`klaar`): kopjes worden vaak eerst opgehaald, en wat erboven komt schuift het weg. Niet als je zelf al verder ging. */
    async naarBlok(sec, klaar) {
      const adres = location.hash, los = new AbortController(); let zelf = false;
      for (const s of ["pointerdown", "wheel", "keydown"]) addEventListener(s, () => { zelf = true; }, { capture: true, passive: true, signal: los.signal });
      menu.openBlok(sec); await klaar; los.abort();
      if (!zelf && location.hash === adres) menu.openBlok(sec);
    },
    /** Een scherm dat niet voor jou is (via een oude link of het adres) opent niet. */
    mag: (sec) => !plekken.has(sec) || !!voorMij(sec),
    /** De hele weg erheen, van buiten naar binnen: ["instellingen", "instellingen/mijncloud", "instellingen/mensen"]. */
    weg(sec) { const uit = [boven(sec)]; while (uit[0].includes("/")) uit.unshift(boven(uit[0].split("/")[1])); return uit; },
    /** Een ander scherm om naar te verwijzen (verband.js), zoals het bij jou in het menu heet. null: daar kun jij nu niet bij. Een blok zonder eigen naam heet naar zijn lijst. */
    doel(sec) {
      if (sec === "meer") return { naam: "Meer", icoon: "tegels", href: "#meer" };
      const p = plekken.get(sec)?.find(({ id, r }) => r.icoon && mag(r) && magLijst(id)); if (!p) return null;
      return { naam: p.r.binnen && p.r.binnen !== "blok" ? MENU[p.id].naam : p.r.naam, icoon: p.r.icoon, href: `#${p.r.sec ? `instellingen/${p.r.sec}` : p.r.naar}` };
    },
    isLijst: (sec) => !!MENU[sec],
    naam: (sec) => MENU[sec]?.naam ?? $(`#settingsNav a[data-sec="${sec}"]`)?.textContent ?? "",
    /** Het tandwiel in de kop op de telefoon: bij een app met eigen instellingen die, en anders alle instellingen. */
    tandwiel(tab) {
      const lijst = TANDWIEL[tab], inrichten = tab === "vandaag" && !!delen.opbouw.titel(tab); // dan staat het tandwiel van Vandaag zelf er niet
      kop.hidden = ["instellingen", ...EIGEN].includes(tab); kop.href = lijst ? `#instellingen/${lijst}` : inrichten ? "#instellingen/indeling" : "#instellingen";
      kop.title = lijst ? MENU[lijst].naam : inrichten ? "Vandaag inrichten" : MENU.begin.naam; kop.setAttribute("aria-label", kop.title);
    },
    /** Hoeveel nieuwe fouten er in het foutlogboek staan. */
    async tel() { const n = await delen.fouten.count().catch(() => fouten); if (n !== fouten) { fouten = n; bij(); } },
  };
  return menu;
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak, instellingen: (m, naam) => m.teken(naam) };
