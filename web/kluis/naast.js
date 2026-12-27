/**
 * Bestanden en Kluis naast elkaar. In de Kluis staat een tweede tabblad met je gewone bestanden: bekijken, en met een tik op het slotje op slot. Andersom
 * gaat iets uit de Kluis naar een map in Bestanden die je zelf kiest. Wat volgens je keuzes in de Kluis hoort gaat hier op slot zodra de Kluis open is
 * (src/kluis/plek.ts weet wat dat is, plek.js doet het).
 *
 * Adressen: #bestanden(/map), #bestand/<nummers met een streepje ertussen>, #wacht, #opslot/<map>, #uit/<item>, #map-bij/<map> en #map-uit/<map>.
 * Zoeken in de Kluis doet het toestel zelf. Alleen wat je op dit tabblad typt gaat naar je cloud, want dat zoekt in Bestanden.
 */
import { KLUISSOORTEN, KLUISSTANDAARD } from "/shared/kluissoorten.js";
import { bytes } from "/shared/weergave.js";
import { bezwaar, doelen, isMap, leesBron, mapVan, zetOpSlot } from "./mappen.js";
import { mapBij, mappenBij, zetErbij } from "./plek.js";
import { watGaat, zetTerug } from "./terug.js";
import { kiesInBestanden, plekIn, plekTekst } from "./waarheen.js";

const MAX_KIES = 100, MAX_BESTAND = 250e6;
const opSlot = (n) => (n === 1 ? "1 bestand staat nu op slot." : `${n} bestanden staan nu op slot.`);

export function maakNaast(k) {
  const { main, $, esc, icoon, knop } = k;
  let plek = { gedrag: KLUISSTANDAARD, mappen: [], laatst: {} }, wacht = [], kanNiet = [], kijkt = false, gekozen = null, q = "", blad = 0, beurt = 0;
  const vergeet = () => { plek = { gedrag: KLUISSTANDAARD, mappen: [], laatst: {} }; wacht = []; kanNiet = []; gekozen = null; q = ""; blad = 0; beurt++; };
  const isDeur = (i) => isMap(i) && plek.mappen.some((m) => m.id === i.bron?.id);
  /** Wat plek.js, mappen.js en terug.js nodig hebben. `b` = de klus (k.begint). */
  const voor = (b) => ({
    items: k.alles, api: k.cloud, haal: k.pak, titel: k.titel, wis: k.wis, mapnaam: (s) => KLUISSOORTEN[s]?.map ?? KLUISSOORTEN.eigen.map, stop: () => { if (!b.vanzelf) k.actief(); return !b.mag(); },
    schrijf: (a, erbij) => (erbij ? k.zetKop(a, { ...k.kopVan(a), ...erbij }) : k.zetKop(null, a)), zet: (blob, naam, extra) => k.zetErin(blob, naam, extra, undefined, () => !b.mag()),
  });
  const waarHeen = (definitief) => (definitief ? "Het origineel is weg." : "Het origineel ligt in de prullenbak van Bestanden.");
  const mis = (l) => (l.length ? ` ${l.length === 1 ? "Dit is intussen gewijzigd en staat nog in Bestanden:" : "Deze zijn intussen gewijzigd en staan nog in Bestanden:"} ${l.slice(0, 3).join(", ")}${l.length > 3 ? "…" : ""}` : "");

  // ───────── Wat er volgens je keuzes op slot hoort ─────────

  async function haalPlek() { const p = await k.cloud("GET", "/api/kluis/plek"); if (p.bestaat) plek = p; }
  /** Kijken wat er wacht. Wat vanzelf mag gaat meteen op slot, de rest staat klaar op #wacht. */
  async function kijk() {
    if (kijkt || !k.isOpen()) return; kijkt = true; const mijn = beurt; let b = null;
    try {
      await haalPlek(); const r = await k.cloud("GET", "/api/kluis/wacht"); if (mijn !== beurt) return;
      const vanzelf = r.items.filter((f) => r.hoe === "alles" || (r.hoe === "mappen" && !f.soort)); wacht = r.items.filter((f) => !vanzelf.includes(f)); kanNiet = r.kanNiet;
      if (!vanzelf.length && !r.mappen.some((m) => { const i = mapBij(k.alles(), m.id); return i && i.naam !== m.naam; })) return;
      b = await k.begint(true); if (!b || mijn !== beurt) return; await k.verbinding();
      // Een Kluismap die je in Bestanden een andere naam gaf, heet hier daarna ook zo.
      for (const m of r.mappen) { const i = mapBij(k.alles(), m.id); if (i && i.naam !== m.naam) await voor(b).schrijf(i, { naam: m.naam }); }
      if (!vanzelf.length) return;
      const u = await zetErbij(voor(b), vanzelf, { definitief: r.origineel === "weg", voortgang: (naam, p) => k.zeg(`${naam} gaat op slot: ${p}%`) });
      if (mijn === beurt) k.zeg(u.aantal ? `${opSlot(u.aantal)}${mis(u.mis)}` : "");
    } catch (err) { if (mijn === beurt && b) k.zeg(b.stop ? "" : err.message); /* zonder verbinding: de volgende keer */ }
    finally { b?.klaar(); kijkt = false; if (mijn === beurt) k.ververs(); }
  }
  /** Boven de lijst: er is iets dat jij moet beslissen. */
  const strook = () => [wacht.length ? `<button type="button" class="bezig let-op" data-tab="wacht">${icoon("slot")}<span class="grow">${wacht.length === 1 ? "1 bestand hoort volgens je keuzes in je Kluis." : `${wacht.length} bestanden horen volgens je keuzes in je Kluis.`}</span>Bekijken</button>` : "",
    kanNiet.length ? `<p class="bezig">${kanNiet.length === 1 ? "Dit bestand blijft in Bestanden, want het is te groot of je moet het nog bewaren:" : "Deze bestanden blijven in Bestanden, want ze zijn te groot of je moet ze nog bewaren:"} ${esc(kanNiet.slice(0, 3).join(", "))}${kanNiet.length > 3 ? "…" : ""}</p>` : ""].join("");

  function wachtlijst() {
    const lijst = wacht, uit = new Set(); let vel = 0; if (!lijst.length) return k.naar("");
    const meta = (f) => [f.soort ? KLUISSOORTEN[f.soort].naam : "In een Kluismap", f.in ? `in ${f.in}` : ""].filter(Boolean).join(" · ");
    main.innerHTML = `${kop("Dit hoort in je Kluis")}<p class="muted">Dat volgt uit je keuzes bij Bestanden en Kluis. Haal het vinkje weg bij wat je nu niet wilt.</p><ul class="lijst"></ul>${bladen}<p class="fout" role="alert"></p><p id="gang" class="bezig" role="status" hidden></p>
      <div class="onder"><button type="button" id="laat">Blijft in Bestanden</button><button type="button" class="primary" id="zet">${icoon("slot")}Op slot zetten</button></div>`;
    const aan = () => lijst.filter((f) => !uit.has(f.id));
    const teken = () => {
      const per = k.perBlad(), n = Math.max(1, Math.ceil(lijst.length / per)); vel = Math.max(0, Math.min(vel, n - 1)); $(".bladen").hidden = n < 2; $(".bladen span").textContent = `${vel + 1} van ${n}`; $("[data-blad='-1']").disabled = !vel; $("[data-blad='1']").disabled = vel >= n - 1;
      $(".lijst").innerHTML = lijst.slice(vel * per, (vel + 1) * per).map((f) => `<li><label class="regel"><input type="checkbox" value="${f.id}" ${uit.has(f.id) ? "" : "checked"}><span><b>${esc(f.naam)}</b><small>${esc(meta(f))}</small></span></label></li>`).join(""); $("#zet").disabled = $("#laat").disabled = !aan().length;
    };
    teken(); $("#terug").onclick = () => k.naar(""); $(".bladen").onclick = (e) => { const b = e.target.closest("[data-blad]"); if (b) { vel += Number(b.dataset.blad); teken(); } };
    $(".lijst").onchange = (e) => { const id = Number(e.target.value); if (e.target.checked) uit.delete(id); else uit.add(id); teken(); };
    $("#laat").onclick = async (e) => {
      const l = aan(), blijft = l.filter((f) => f.soort); if (!blijft.length) { $(".fout").textContent = "Wat in een Kluismap staat hoort in je Kluis. Verplaats het in Bestanden naar een andere map."; return; }
      e.currentTarget.disabled = true; try { await k.cloud("PUT", "/api/kluis/plek/blijft", { ids: blijft.map((f) => f.id), blijft: true }); wacht = wacht.filter((f) => !blijft.includes(f)); if (wacht.length) wachtlijst(); else k.naar(""); } catch (err) { $(".fout").textContent = err.message; teken(); }
    };
    $("#zet").onclick = () => { const l = aan(); doe(async (b, gang) => { const u = await zetErbij(voor(b), l, { definitief: plek.gedrag.origineel === "weg", voortgang: gang }); wacht = wacht.filter((f) => !l.includes(f)); k.meld(`${u.aantal ? `${opSlot(u.aantal)} ${waarHeen(plek.gedrag.origineel === "weg")}` : ""}${mis(u.mis)}`.trim()); k.naar(""); }); };
  }

  // ───────── Een klus met een knop ─────────

  const kop = (titel, rechts = "") => `<div class="kop">${knop("terug", "links", "Terug")}<h1>${esc(titel)}</h1>${rechts}</div>`;
  const bladen = `<div class="bladen"><button type="button" data-blad="-1">Vorige</button><span class="muted"></span><button type="button" data-blad="1">Volgende</button></div>`;
  /** Voert `werk(klus, voortgang)` uit; het scherm heeft #gang, .fout en knoppen. Gaat er iets mis, dan staat het daar, of bovenaan de lijst als je al ergens anders bent. */
  async function doe(werk) {
    const fout = $(".fout"), gang = $("#gang"), knoppen = [...main.querySelectorAll("#zet, #laat, #def, #blijf, #naar, #m, .keuzes button")], mijn = beurt; knoppen.forEach((x) => (x.disabled = true)); fout.textContent = ""; gang.hidden = false; gang.textContent = "Bezig…";
    const b = await k.begint(); if (!b) { gang.hidden = true; fout.textContent = "Er is nog iets anders bezig. Probeer het zo opnieuw."; knoppen.forEach((x) => (x.disabled = false)); return; }
    try { await k.verbinding(); await werk(b, (naam, p) => { gang.textContent = `${p}% · ${naam}`; }); }
    catch (err) { if (mijn !== beurt) return; if (!fout.isConnected) { k.meld(err.message); k.ververs(); return; } fout.textContent = err.message; gang.hidden = true; knoppen.forEach((x) => (x.disabled = false)); }
    finally { b.klaar(); }
  }
  /** Eerst iets ophalen, dan pas het scherm. `teken` krijgt null als je intussen ergens anders bent. */
  async function laden(titel, terug, haal) {
    const mijn = beurt, hier = location.hash; main.innerHTML = `${kop(titel)}<p class="muted" role="status">Openen…</p>`; $("#terug").onclick = () => k.naar(terug);
    try { const r = await haal(); return mijn === beurt && location.hash === hier ? r : null; } catch (err) { if (mijn === beurt && location.hash === hier) $("[role=status]").textContent = err.message; return null; }
  }
  const weet = (gedeeld) => `<ul class="weet"><li>Zoeken, delen en de assistent werken er niet meer voor.</li><li>Ben je je wachtwoord en je herstelcode kwijt, dan is de inhoud voorgoed weg.</li><li>In oude back-ups staat het nog leesbaar tot die verlopen.</li>${gedeeld ? "<li>Dit wordt gedeeld. Dat stopt.</li>" : ""}</ul>`;
  const weg = () => `<label class="vink"><input type="checkbox" id="def" ${plek.gedrag.origineel === "weg" ? "checked" : ""}>Origineel meteen definitief weg, niet eerst naar de prullenbak</label>`;
  const onder = (tegen, tekst, icon) => `<p class="fout" role="alert">${esc(tegen)}</p><p id="gang" class="bezig" role="status" hidden></p><button type="button" class="primary" id="zet" ${tegen ? "disabled" : ""}>${icoon(icon)}${tekst}</button>`;

  // ───────── Het tabblad Bestanden ─────────

  const tabs = (nu) => `<div class="tabs" role="tablist" aria-label="Kluis of Bestanden">${[["", "slot", "Kluis"], ["bestanden", "map", "Bestanden"]].map(([h, i, n]) => `<button type="button" role="tab" data-tab="${h}" aria-selected="${h === nu}">${icoon(i)}${n}</button>`).join("")}</div>`;
  async function bestanden(id) {
    const mijn = beurt; let r = null, fout = "", gezocht = null, ronde = 0;
    main.innerHTML = `${id ? kop("Bestanden") : `<div class="kop">${knop("sluit", "links", "Terug naar je cloud")}<h1>Kluis</h1>${knop("slot", "slot", "Op slot doen")}</div>${tabs("bestanden")}`}
      <input type="search" id="zoek" placeholder="Zoeken in Bestanden" aria-label="Zoeken in Bestanden" autocomplete="off" value="${esc(q)}"><p id="bezig" class="bezig" role="status" hidden></p><ul class="lijst"></ul>${bladen}<p class="fout" role="alert"></p><div class="onder"></div>`;
    k.zeg(k.bericht()); if (!id) { $("#sluit").onclick = k.sluit; $("#slot").onclick = k.opSlot; }
    const rijen = () => (gezocht ?? r)?.items ?? [];
    const teken = () => {
      const alle = rijen(), per = k.perBlad(), n = Math.max(1, Math.ceil(alle.length / per)); blad = Math.max(0, Math.min(blad, n - 1));
      $(".lijst").innerHTML = alle.slice(blad * per, (blad + 1) * per).map((f) => {
        const meta = f.isMap ? (f.kluis ? "Kluismap: de inhoud staat op slot" : gezocht && f.in ? `in ${f.in}` : "") : [k.dag(f.gewijzigd), f.grootte >= 1000 ? bytes(f.grootte) : "", f.gedeeld ? "gedeeld" : "", f.soort ? "hoort in je Kluis" : "", gezocht && f.in ? `in ${f.in}` : ""].filter(Boolean).join(" · "), icon = f.isMap ? "map" : k.plaatje({ soort: "bestand", naam: f.naam });
        if (gekozen && !f.isMap) return `<li><label class="regel"><input type="checkbox" value="${f.id}" ${gekozen.has(f.id) ? "checked" : ""}><span><b>${esc(f.naam)}</b><small>${esc(meta)}</small></span></label></li>`;
        return `<li><button type="button" class="regel" data-open="${f.id}"><span class="tegel${f.kluis ? " deur" : ""}">${icoon(f.kluis ? "slot" : icon)}</span><span><b>${esc(f.naam)}</b><small>${esc(meta)}</small></span></button>${gekozen || f.kluis ? "" : `<button type="button" class="kaal icoonknop" data-slot="${f.id}" aria-label="Op slot zetten: ${esc(f.naam)}">${icoon("slot")}</button>`}</li>`;
      }).join("") || (r || fout ? `<li class="leeg">${icoon(gezocht ? "zoek" : "map")}${fout ? esc(fout) : gezocht ? "Niets gevonden." : id ? "Deze map is leeg." : "Je hebt nog niets in Bestanden."}</li>` : `<li class="leeg">Openen…</li>`);
      $(".bladen").hidden = n < 2; $(".bladen span").textContent = `${blad + 1} van ${n}`; $("[data-blad='-1']").disabled = !blad; $("[data-blad='1']").disabled = blad >= n - 1;
      const o = $(".onder"); o.hidden = !alle.some((f) => !f.isMap);
      o.innerHTML = gekozen ? `<button type="button" id="niet">Annuleren</button><button type="button" class="primary" id="zet" ${gekozen.size ? "" : "disabled"}>${icoon("slot")}${gekozen.size ? `Op slot zetten (${gekozen.size})` : "Op slot zetten"}</button>` : `<button type="button" id="meer">${icoon("vink")}Meer kiezen</button>`;
      if ($("#meer")) $("#meer").onclick = () => { gekozen = new Set(); teken(); }; if ($("#niet")) $("#niet").onclick = () => { gekozen = null; teken(); }; if ($("#zet")) $("#zet").onclick = () => k.naar(`bestand/${[...gekozen].join("-")}`);
    };
    const mag = () => mijn === beurt && $(".onder") && location.hash.slice(1) === (id ? `bestanden/${id}` : "bestanden");
    async function zoek() {
      const nu = ++ronde; if (!q) { gezocht = null; return teken(); }
      try { const u = await k.cloud("POST", "/api/kluis/naast/zoek", { q }); if (nu === ronde && mag()) { gezocht = u; teken(); } } catch (err) { if (nu === ronde && mag()) $(".fout").textContent = err.message; }
    }
    teken(); if (id) $("#terug").onclick = () => { blad = 0; q = ""; k.naar(r?.boven ? `bestanden/${r.boven}` : "bestanden"); };
    let typ; $("#zoek").oninput = (e) => { q = e.target.value.trim(); blad = 0; clearTimeout(typ); typ = setTimeout(zoek, 250); };
    $(".bladen").onclick = (e) => { const b = e.target.closest("[data-blad]"); if (b) { blad += Number(b.dataset.blad); teken(); } };
    $(".lijst").onchange = (e) => { const nr = Number(e.target.value); if (!e.target.checked) gekozen.delete(nr); else if (gekozen.size < MAX_KIES) gekozen.add(nr); teken(); };
    $(".lijst").onclick = (e) => {
      const s = e.target.closest("[data-slot]")?.dataset.slot, f = rijen().find((x) => String(x.id) === (s ?? e.target.closest("[data-open]")?.dataset.open)); if (!f) return;
      if (s) return k.naar(f.isMap ? `opslot/${f.id}` : `bestand/${f.id}`); if (f.isMap) { blad = 0; q = ""; return k.naar(f.kluis ? `map-bij/${f.id}` : `bestanden/${f.id}`); }
      k.kijk(f.naam, (per) => (f.grootte > MAX_BESTAND ? Promise.reject(new Error("Dit bestand is te groot om hier te openen. Open het bij Bestanden.")) : leesBron({ api: k.cloud }, f, per)), () => k.naar(`bestand/${f.id}`));
    };
    try { r = await k.cloud("GET", `/api/kluis/naast/${id}`); } catch (err) { if (id && err.status === 404) return mag() && k.vervang("bestanden"); fout = err.message; }
    if (!mag()) return; if (r?.kluismap === id && id) return k.vervang(`map-bij/${id}`); if (id && r) $("h1").textContent = r.naam; teken(); if (q) zoek();
  }

  // ───────── Op slot zetten ─────────

  /** Losse bestanden, uit het tabblad of met een knop in Bestanden. */
  async function bestand(ids) {
    const terug = () => { gekozen = null; k.naar(lijst?.[0]?.map ? `bestanden/${lijst[0].map}` : "bestanden"); }; let lijst;
    lijst = await laden(ids.length === 1 ? "Op slot zetten" : "Bestanden op slot zetten", "bestanden", async () => { if (!plek.bestaat) await haalPlek().catch(() => {}); return Promise.all(ids.map((id) => k.cloud("GET", `/api/kluis/naast/bestand/${id}`))); }); if (!lijst) return;
    const een = lijst.length === 1 ? lijst[0] : null, soort = lijst.some((f) => f.soort), hier = k.hier(), groot = lijst.find((f) => f.grootte > MAX_BESTAND), tegen = lijst.find((f) => f.weigering)?.weigering ?? (groot ? `Groter dan 250 MB past niet in de Kluis: ${groot.naam}` : "");
    main.innerHTML = `${kop(een ? een.naam : `${lijst.length} bestanden`)}<p>${een ? "Dit gaat naar je Kluis. Daarna kan alleen jij erbij." : "Deze bestanden gaan naar je Kluis. Daarna kan alleen jij erbij."}</p>${weet(lijst.some((f) => f.gedeeld))}
      <label>Map in je Kluis<select id="m">${soort ? `<option value="soort">${een ? esc(KLUISSOORTEN[een.soort].map) : "Per soort in een eigen map"}</option>` : ""}<option value="" ${soort || hier ? "" : "selected"}>Bovenaan in je Kluis</option>${doelen(k.alles(), { id: "" }).filter((m) => !(een?.soort && k.alles().get(m.id)?.voor === een.soort)).map((m) => `<option value="${m.id}" ${!soort && m.id === hier ? "selected" : ""}>${esc(m.naam)}</option>`).join("")}</select></label>
      ${weg()}${onder(tegen, "Op slot zetten", "slot")}`;
    $("#terug").onclick = terug;
    $("#zet").onclick = () => { const m = $("#m").value, definitief = $("#def").checked; doe(async (b, gang) => {
      const u = await zetErbij(voor(b), lijst.map((f) => ({ ...f, mappen: [] })), { doel: m === "soort" ? undefined : m, definitief, voortgang: gang }); gekozen = null; wacht = wacht.filter((f) => !ids.includes(f.id));
      const i = [...k.alles().values()].find((x) => !x.weg && x.bron?.id === lijst[0].id && x.bron.sha === lijst[0].sha); k.meld(`${u.aantal ? `${opSlot(u.aantal)} ${waarHeen(definitief)}` : ""}${mis(u.mis)}`.trim()); k.naar(i?.in ? `map/${i.in}` : "");
    }); };
  }
  /** Een hele map. Blijft hij zichtbaar in Bestanden, dan wordt het een Kluismap; anders verdwijnt hij daar in één keer. */
  async function map(id) {
    const b = await laden("Map op slot zetten", "bestanden", async () => { await haalPlek().catch(() => {}); return k.cloud("GET", `/api/kluis/bron/${id}`); }); if (!b) return;
    if (plek.mappen.some((m) => m.id === id)) return k.vervang(`map-bij/${id}`);
    const n = b.items.filter((f) => !f.isMap).length, tegen = bezwaar(b, k.alles());
    main.innerHTML = `${kop(b.naam)}<p>Alles in deze map (${n === 1 ? "1 bestand" : `${n} bestanden`}) gaat naar je kluis. Daarna kan alleen jij erbij.</p>${weet(b.gedeeld)}
      ${b.gedeeld ? "" : `<label class="vink"><input type="checkbox" id="blijf" checked><span>De map blijft in Bestanden staan, met een slotje. Wat je er later in zet gaat ook op slot.</span></label>`}${weg()}${onder(tegen, "Op slot zetten", "slot")}`;
    $("#terug").onclick = () => k.naar(b.boven ? `bestanden/${b.boven}` : "bestanden");
    $("#zet").onclick = () => { const definitief = $("#def").checked, blijf = !!$("#blijf")?.checked; doe(async (klus, gang) => {
      const vers = await k.cloud("GET", `/api/kluis/bron/${id}`), nee = bezwaar(vers, k.alles()); if (nee) throw new Error(nee);
      if (!blijf) { const r = await zetOpSlot(voor(klus), vers, { definitief, voortgang: gang }); k.meld(`${opSlot(r.aantal)} ${waarHeen(definitief)}`); return k.naar(`map/${r.map.id}`); }
      await k.cloud("PUT", `/api/kluis/plek/map/${id}`, { kluis: true }); await haalPlek(); const m = await mappenBij(voor(klus), [{ id, naam: vers.naam }]), w = (await k.cloud("GET", "/api/kluis/wacht")).items.filter((f) => f.mappen.some((x) => x.id === id));
      const u = await zetErbij(voor(klus), w, { definitief, voortgang: gang }); wacht = wacht.filter((f) => !w.some((x) => x.id === f.id)); k.meld(`${u.aantal ? `${opSlot(u.aantal)} ${waarHeen(definitief)}` : "Dit is nu een Kluismap."}${mis(u.mis)}`); k.naar(`map/${m.id}`);
    }); };
  }
  /** Vanuit Bestanden op een Kluismap getikt: de map die erbij hoort, en meteen op slot wat er nog in stond. */
  async function deur(id) {
    const al = mapBij(k.alles(), id); if (al) { k.vervang(`map/${al.id}`); return kijk(); }
    const r = await laden("Kluismap", "", () => k.cloud("GET", `/api/kluis/naast/${id}`)); if (!r) return; if (!r.kluismap) return k.vervang(`opslot/${id}`); if (r.kluismap !== id) return deur(r.kluismap);
    const b = await k.begint(); if (!b) return k.vervang(""); let m; try { m = await mappenBij(voor(b), [{ id, naam: r.naam }]); } catch (err) { k.meld(err.message); return k.vervang(""); } finally { b.klaar(); } k.vervang(`map/${m.id}`); kijk();
  }

  // ───────── Uit de Kluis ─────────

  const wat = ({ bestanden: { length: b }, notities: { length: n } }) => [b === 1 ? "1 bestand" : b ? `${b} bestanden` : "", n === 1 ? "1 notitie" : n ? `${n} notities` : ""].filter(Boolean).join(", ");
  const gewoon = (w) => `<ul class="weet"><li>Je cloud kan het daarna weer lezen. Zoeken, delen en de assistent werken er weer voor.</li>${w.notities.length ? "<li>Een notitie wordt een tekstbestand.</li>" : ""}<li>In je kluis gaat het naar de prullenbak. Daar blijft het nog ${k.bewaarDagen()} dagen.</li>${w.blijft.length ? "<li>Wat niet te openen is, blijft in je kluis.</li>" : ""}</ul>`;
  /** Een map (of één ding) naar een map in Bestanden die je zelf kiest. */
  async function uit(id) {
    const i = k.item(id); if (!i || !k.kanUit(i)) return k.vervang(""); if (isDeur(i)) return k.vervang(`map-uit/${i.bron.id}`);
    const ouder = mapVan(k.alles(), i)?.id, terug = ouder ? `map/${ouder}` : "", w = watGaat(k.alles(), i); let naar = { id: 0, naam: "" }, zelf = false;
    main.innerHTML = `${kop(k.titel(i))}<p>${isMap(i) ? (wat(w) ? `Alles in deze map gaat naar Bestanden (${wat(w)}).` : "Deze map gaat naar Bestanden.") : "Dit gaat naar Bestanden."}</p>${gewoon(w)}<button type="button" class="keuze plek" id="naar" ${i.naar ? "hidden" : ""}>${icoon("map-in")}<span></span></button>${onder("", "Naar Bestanden", "extern")}`;
    const teken = () => { $("#naar span").textContent = plekTekst(naar); }; teken(); $("#terug").onclick = () => k.naar(terug);
    $("#naar").onclick = async () => { const p = await kiesInBestanden(k, { titel: "Welke map?", nu: naar.id }); if (p && $("#naar")) { naar = p; zelf = true; teken(); } };
    // Waar het stond voordat het op slot ging staat klaar.
    if (i.bron?.id) k.cloud("GET", `/api/kluis/uit/plek/${i.bron.id}`).then((p) => { if (!zelf && $("#naar span") && location.hash === `#uit/${id}`) { naar = p; teken(); } }).catch(() => {});
    $("#zet").onclick = () => { const scherm = $("#gang"); doe(async (b, gang) => {
      const v = voor(b), r = await zetTerug({ ...v, stop: () => v.stop() || !scherm.isConnected }, i, { doel: naar.id, voortgang: gang }); k.meld(terugTekst(i, r)); k.naar(terug);
    }); };
  }
  const terugTekst = (i, r) => `${isMap(i) ? `De map ${r.naam} staat nu in Bestanden.` : `${r.naam} staat nu in Bestanden.`}${r.mis.length ? ` Dit ging niet open en blijft in je kluis: ${r.mis.slice(0, 3).join(", ")}${r.mis.length > 3 ? "…" : ""}` : ""}`;
  /** Een Kluismap wordt weer een gewone map: met alles terug, of alleen het slotje eraf. */
  async function deurWeg(id) {
    const r = await laden("Kluismap", "", async () => { await haalPlek(); return k.cloud("GET", `/api/kluis/naast/${id}`); }); if (!r) return;
    const m = mapBij(k.alles(), id), w = m && watGaat(k.alles(), m), terug = m ? `map/${m.id}` : ""; if (r.kluismap !== id) return k.vervang(terug);
    const keuze = (nr, icon, naam, uitleg) => `<button type="button" class="keuze" data-doe="${nr}">${icoon(icon)}<span><b>${naam}</b><small>${uitleg}</small></span></button>`;
    main.innerHTML = `${kop(r.naam)}<p>Dit is een Kluismap: hij staat in Bestanden, en wat erin komt gaat op slot. Wil je er weer een gewone map van maken?</p><div class="keuzes ruim">${wat(w ?? { bestanden: [], notities: [] }) ? keuze("terug", "extern", "Ja, met alles terug naar Bestanden", `${wat(w)}. Je cloud kan het daarna weer lezen.`) : ""}${keuze("los", "map", "Ja, alleen de map", "Wat al op slot staat blijft in je Kluis.")}</div><p class="fout" role="alert"></p><p id="gang" class="bezig" role="status" hidden></p>`;
    $("#terug").onclick = () => k.naar(terug);
    main.querySelectorAll("[data-doe]").forEach((x) => (x.onclick = () => doe(async (b, gang) => {
      await k.cloud("PUT", `/api/kluis/plek/map/${id}`, { kluis: false }); await haalPlek();
      if (x.dataset.doe === "los") { k.meld(`${r.naam} is weer een gewone map.`); return k.naar(terug); }
      const v = voor(b), i = await v.schrijf(m, { naar: id }); k.meld(terugTekst(i, await zetTerug(v, i, { voortgang: gang }))); k.naar("");
    })));
  }
  /** Een map uit de Kluis ook in Bestanden tonen, zodat je er daar iets in kunt zetten. */
  async function toonInBestanden(i) {
    const b = await k.begint(); if (!b) throw new Error("Er is nog iets anders bezig. Probeer het zo opnieuw.");
    try { await k.verbinding(); const m = await k.cloud("POST", "/api/kluis/plek/map", { naam: i.naam }); await voor(b).schrijf(i, { bron: { id: m.id } }); await haalPlek(); k.meld(`${m.naam} staat nu ook in Bestanden. Wat je daar in die map zet, gaat op slot.`); } finally { b.klaar(); }
  }

  main.addEventListener("click", (e) => { const n = e.target.closest("[data-tab]"); if (n) { blad = 0; k.naar(n.dataset.tab); } });
  return {
    tabs, strook, kijk, vergeet, isDeur, toonInBestanden, plek: () => plek,
    onthoud(soort, waar, map) { plek = { ...plek, laatst: { ...plek.laatst, [soort]: { waar, map } } }; k.cloud("PUT", "/api/kluis/plek/laatst", { soort, waar, map }).catch(() => {}); },
    /** Een Kluismap hernoem je op beide plekken. */
    async hernoemd(i) { if (isDeur(i)) await k.cloud("PUT", `/api/kluis/plek/map/${i.bron.id}`, { kluis: true, naam: i.naam }); },
    /** Hoort dit adres hier? Dan tekent het zichzelf. */
    toon(h) {
      const [a, id = "", over] = h.split("/"), nr = /^\d{1,15}$/.test(id) ? Number(id) : 0; if (over !== undefined) return false; if (a !== "bestanden") gekozen = a === "bestand" ? gekozen : null;
      if (a === "bestanden" && (nr || !id)) bestanden(nr); else if (a === "bestand" && /^\d{1,15}(-\d{1,15})*$/.test(id)) bestand(id.split("-").slice(0, MAX_KIES).map(Number)); else if (h === "wacht") wachtlijst(); else if (h === "opslot") k.vervang("bestanden");
      else if (a === "opslot" && nr) map(nr); else if (a === "map-bij" && nr) deur(nr); else if (a === "map-uit" && nr) deurWeg(nr); else if (a === "uit" && id) uit(id); else return false; return true;
    },
    /** De terugknop van de telefoon doet op deze schermen hetzelfde als de knop linksboven. */
    terug() { if (!/^#(bestanden|bestand|wacht|opslot|map-uit|uit)(\/|$)/.test(location.hash)) return false; if ($("#terug")) $("#terug").click(); else k.naar(""); return true; },
  };
}
