import { tijd } from "/shared/weergave.js";
import { lager, luister } from "/shared/geluid.js";
import { KOP, maakOor, naarMu, wavMu } from "./oor.js";
import { vast } from "./maand.js";
import { schermHoogte } from "/shared/schermhoogte.js";

/**
 * Slaappraat: luistert met het scherm aan en bewaart alleen de stukjes waarin je iets zegt, versleuteld in de kluis. Een nacht is één
 * item met de tijden; het geluid staat in bestanden die daarbij horen (bij: <nacht>), een paar minuten per keer weggeschreven.
 */
const HZ = 16_000, MAX_UREN = 12, MAX_GELUID = 45 * 60_000, DAG = 864e5;

function maak(k) {
  const { main, $, esc, knop, icoon } = k, opslag = vast(k, "slaappraat", "Slaappraat: instellingen", { gevoelig: 2, bewaar: 14 });
  const nachten = () => k.items().filter((i) => i.soort === "slaappraat" && i.wat === "nacht").sort((a, b) => b.begin - a.begin), inhoud = ({ id, versie, delen, weg, ...over }) => over;
  const naam = (n) => { const d = new Date(n.begin - 6 * 36e5); return `Nacht van ${d.toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short" })}`; }, stukjes = (n) => Object.entries(n.stukjes).map(([t, s]) => ({ t: Number(t), ...s })).sort((a, b) => a.t - b.t);
  let bezig = null, bericht = "", speler = null; const geluid = new Map();

  // ───────── Luisteren ─────────

  async function start() {
    const o = bezig = { begin: Date.now(), wacht: [], n: 0, totaal: 0, fout: "" }; nachtscherm();
    try {
      let oor; o.mic = await luister((s) => { k.actief(); if (!oor || bezig !== o) return; const l = o.deel > 1 ? lager([s], o.mic.hz, HZ).stukken[0] : s; oor.hoor(l); meter(oor); }, { hz: HZ, ruw: true });
      if (bezig !== o) return o.mic.stop();
      o.deel = Math.ceil(o.mic.hz / HZ); o.hz = Math.round(o.mic.hz / o.deel);
      oor = o.oor = maakOor({ hz: o.hz, gevoelig: opslag.lees().gevoelig, stukje: (s) => { if (o.totaal > MAX_GELUID) return; o.totaal += s.duur; o.n++; o.wacht.push({ t: o.begin + s.begin, d: s.duur, db: s.luid, mu: naarMu(s.pcm) }); tel(); } });
      o.begin = Date.now(); o.scherm = await navigator.wakeLock?.request("screen").catch(() => null);
      o.klok = setInterval(() => { tikt(); if (Date.now() - o.begin > MAX_UREN * 36e5) stop(); else if (o.wacht.length && Date.now() - (o.laatst ?? o.begin) > 3 * 60_000) schrijf(o); }, 15_000);
    } catch (e) { bezig = null; bericht = e.message; lijst(); }
  }
  /** Wat klaarligt versleutelen en wegzetten. Lukt het niet, dan blijft het staan voor de volgende keer. */
  function schrijf(o) {
    o.keten = (o.keten ?? Promise.resolve()).then(async () => {
      o.laatst = Date.now(); const wacht = o.wacht.splice(0); if (!wacht.length || !k.isOpen()) return;
      try {
        o.nacht ??= await k.schrijf(null, { soort: "slaappraat", wat: "nacht", naam: "Slaappraat", begin: o.begin, eind: Date.now(), hz: o.hz, stukjes: {} });
        const f = await k.bewaarBestand(new Blob([wavMu(wacht.map((s) => s.mu), o.hz)], { type: "audio/wav" }), "slaappraat.wav", { bij: o.nacht.id }), erbij = {}; let p = 0; for (const s of wacht) { erbij[s.t] = { d: s.d, db: s.db, f: f.id, p, n: s.mu.length }; p += s.mu.length; }
        o.nacht = await k.schrijf(o.nacht, { ...inhoud(o.nacht), eind: Date.now(), stukjes: { ...o.nacht.stukjes, ...erbij } }); o.fout = "";
      } catch (e) { o.wacht.unshift(...wacht); o.fout = e.message; }
      tel();
    });
    return o.keten;
  }
  async function stop(weg = false) {
    const o = bezig; if (!o) return; o.oor?.stop(); bezig = null; clearInterval(o.klok); o.scherm?.release().catch(() => {}); o.mic?.stop();
    if (weg) return; main.innerHTML = `<p class="muted">Bewaren…</p>`; await schrijf(o);
    bericht = o.fout ? `Niet alles is bewaard: ${o.fout}` : o.n ? "" : "Er was niets te horen."; if (k.isOpen()) o.nacht ? k.naar(`slaappraat/${o.nacht.id}`) : lijst();
  }
  function nachtscherm() {
    main.innerHTML = `<div class="gz-nacht"><p class="gz-klok"></p><div class="gz-meter" aria-hidden="true"><i></i></div><p id="aantal" role="status">Even wachten…</p><p>Leg je telefoon met het scherm naar boven naast je, aan de lader. Laat dit scherm open: je kluis blijft zo lang open.</p><button type="button" id="stop">Stoppen</button></div>`;
    $("#stop").onclick = () => stop(); tikt();
  }
  const tikt = () => { const el = $(".gz-klok"); if (el) el.textContent = tijd(Date.now()); };
  const tel = () => { const el = $("#aantal"); if (el && bezig) el.textContent = bezig.fout ? `Bewaren lukt nu niet. We proberen het opnieuw.` : bezig.n === 1 ? "Eén keer iets gehoord" : bezig.n ? `${bezig.n} keer iets gehoord` : "Ik luister"; };
  let vorige = 0; const meter = (oor) => { if (Date.now() - vorige < 250) return; vorige = Date.now(); const i = $(".gz-meter i"); if (i) i.style.width = `${Math.round(oor.niveau * 100)}%`; if (bezig && !bezig.gehoord) { bezig.gehoord = true; tel(); } };

  // ───────── Terugluisteren ─────────

  async function opruimen() {
    const grens = Date.now() - opslag.lees().bewaar * DAG; for (const n of nachten()) if (n.begin < grens) await weg(n);
  }
  async function weg(n) { for (const f of k.items().filter((i) => i.bij === n.id)) await k.wis(f); await k.wis(n); }
  function lijst() {
    const l = nachten(); main.innerHTML = `<div class="kop">${knop("terug", "links", "Terug")}<h1>Slaappraat</h1>${knop("inst", "instellingen", "Slaappraat instellen")}</div><p class="bezig" role="status" ${bericht ? "" : "hidden"}>${esc(bericht)}</p><ul class="lijst">${l.slice(0, Math.max(3, Math.floor((schermHoogte() - 200) / 58))).map((n) => { const a = Object.keys(n.stukjes).length; return `<li><button type="button" class="regel" data-id="${n.id}"><span class="tegel">${icoon("maan")}</span><span><b>${esc(naam(n))}</b><small>${esc(`${tijd(n.begin)} tot ${tijd(n.eind)}`)} · ${a === 1 ? "één stukje" : `${a} stukjes`}</small></span></button></li>`; }).join("") || `<li class="leeg">${icoon("maan")}Zet dit aan als je gaat slapen. Alleen als je iets zegt, wordt dat bewaard.</li>`}</ul><div class="onder"><button type="button" class="primary" id="start">${icoon("geluid")}Luisteren</button></div>`;
    $("#terug").onclick = () => k.naar(""); $("#start").onclick = () => { bericht = ""; start(); }; $("#inst").onclick = instellen; $(".lijst").onclick = (e) => { const b = e.target.closest("[data-id]"); if (b) k.naar(`slaappraat/${b.dataset.id}`); };
  }
  function nacht(id, blad = 0) {
    const n = k.item(id); if (!n) return lijst(); const alle = stukjes(n), per = Math.max(4, Math.floor((schermHoogte() - 170) / 58)), bladen = Math.max(1, Math.ceil(alle.length / per));
    main.innerHTML = `<div class="kop">${knop("terug", "links", "Terug")}<h1>${esc(naam(n))}</h1>${knop("weg", "prullenbak", "Nacht verwijderen")}</div><p class="fout" role="alert"></p><ul class="lijst">${alle.slice(blad * per, (blad + 1) * per).map((s) => `<li><button type="button" class="regel" data-t="${s.t}"><span class="tegel">${icoon("speel")}</span><span><b>${tijd(s.t)}</b><small>${Math.max(1, Math.round(s.d / 1000))} seconden</small></span></button><button type="button" class="kaal icoonknop" data-wis="${s.t}" aria-label="Stukje verwijderen">${icoon("prullenbak")}</button></li>`).join("") || `<li class="leeg">${icoon("maan")}Geen stukjes.</li>`}</ul><div class="bladen" ${bladen > 1 ? "" : "hidden"}><button type="button" data-blad="-1" ${blad ? "" : "disabled"}>Vorige</button><span class="muted">${blad + 1} van ${bladen}</span><button type="button" data-blad="1" ${blad < bladen - 1 ? "" : "disabled"}>Volgende</button></div>`;
    const probeer = async (f) => { try { $(".fout").textContent = ""; await f(); } catch (e) { if ($(".fout")) $(".fout").textContent = e.message; } };
    $("#terug").onclick = () => k.naar("slaappraat"); main.querySelectorAll("[data-blad]").forEach((b) => { b.onclick = () => nacht(id, blad + Number(b.dataset.blad)); });
    $("#weg").onclick = () => { k.venster(`<h2>Deze nacht verwijderen?</h2><p class="muted">Het geluid gaat naar de prullenbak van je kluis.</p><p class="fout" role="alert"></p><div class="rij"><button type="button" class="grow" data-dicht>Annuleren</button><button type="button" class="primary grow" id="ja">Verwijderen</button></div>`); $("#ja", k.dialoog).onclick = async () => { try { await weg(n); k.sluitVenster(); k.naar("slaappraat"); } catch (e) { $(".fout", k.dialoog).textContent = e.message; } }; };
    main.querySelectorAll("[data-t]").forEach((b) => { b.onclick = () => probeer(() => speel(n, n.stukjes[b.dataset.t], b)); });
    main.querySelectorAll("[data-wis]").forEach((b) => { b.onclick = () => probeer(async () => { const s = { ...n.stukjes }, f = s[b.dataset.wis].f; delete s[b.dataset.wis]; await k.schrijf(n, { ...inhoud(n), stukjes: s }); const best = k.item(f); if (best && !Object.values(s).some((x) => x.f === f)) await k.wis(best); nacht(id, blad); }); });
  }
  async function speel(n, s, el) {
    const zelfde = speler?.el === el; stil(); if (zelfde) return;
    if (!geluid.has(s.f)) { const f = k.item(s.f); if (!f) throw new Error("Dit geluid staat niet meer in je kluis"); geluid.set(s.f, new Uint8Array(await (await k.haal(f)).arrayBuffer())); }
    if (!el.isConnected) return; const url = URL.createObjectURL(new Blob([wavMu([geluid.get(s.f).subarray(KOP + s.p, KOP + s.p + s.n)], n.hz)], { type: "audio/wav" })), a = new Audio(url); speler = { a, el, url }; $(".tegel", el).innerHTML = icoon("stop"); a.onended = stil; await a.play();
  }
  function stil() { const s = speler; speler = null; if (!s) return; s.a.pause(); URL.revokeObjectURL(s.url); const t = s.el.querySelector(".tegel"); if (t) t.innerHTML = icoon("speel"); }
  function instellen() {
    const i = opslag.lees(), kies = (naam, label, opties, nu) => `<label>${label}<select name="${naam}">${opties.map(([w, t]) => `<option value="${w}" ${w === nu ? "selected" : ""}>${t}</option>`).join("")}</select></label>`;
    k.venster(`<form><h2>Slaappraat instellen</h2>${kies("gevoelig", "Hoe goed luisteren", [[1, "Ook zacht praten"], [2, "Gewoon"], [3, "Alleen duidelijk geluid"]], i.gevoelig)}${kies("bewaar", "Nachten bewaren", [[7, "1 week"], [14, "2 weken"], [30, "1 maand"]], i.bewaar)}<p class="fout" role="alert"></p><div class="rij"><button type="button" class="grow" data-dicht>Annuleren</button><button class="primary grow">Opslaan</button></div></form>`);
    k.formulier($("form", k.dialoog), async (e) => { await opslag.zet({ gevoelig: Number(e.gevoelig.value), bewaar: Number(e.bewaar.value) }); k.sluitVenster(); });
  }

  return {
    toon([id] = []) { if (id) return nacht(id); lijst(); opruimen().catch(() => {}); },
    weg() { stil(); geluid.clear(); if (bezig) { const o = bezig; stop(true); schrijf(o); } },
    // Met de terugknop stopt het luisteren niet per ongeluk.
    terug: () => !!bezig,
    dicht() { stil(); geluid.clear(); stop(true); bericht = ""; },
  };
}
export const deel = { id: "slaappraat", naam: "Slaappraat", icoon: "geluid", soorten: ["slaappraat"], onderdeel: "slaappraat", maak };
