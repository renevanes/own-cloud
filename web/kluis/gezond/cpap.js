import { Zip } from "/shared/zip.js";
import { csv, dagVan, kortDag, maandbak } from "./maand.js";
import { leesMyAir, nacht } from "./regels.js";
import { schermHoogte } from "/shared/schermhoogte.js";

/** CPAP: één regel per nacht, zelf ingevuld of uit een export van myAir. Alleen bijhouden; er staat bewust geen oordeel bij. */
const TOON = { usage: "Gebruik", ahi: "AHI", leak95: "Lek", score: "Score" };

function maak(k) {
  const { main, $, esc, knop, icoon } = k, bak = maandbak(k, "cpap", "CPAP"); let veld = "usage", dagen = 30, blad = 0, bericht = "";
  const uren = (m) => `${Math.floor(m / 60)}:${String(Math.round(m % 60)).padStart(2, "0")}`, getal = (x, n = 1) => x.toLocaleString("nl-NL", { maximumFractionDigits: n }), schrijf = (v, x) => (x === undefined ? "–" : v === "usage" ? uren(x) : getal(x));
  const gem = (l, v) => { const x = l.map(([, n]) => n[v]).filter((y) => y !== undefined); return x.length ? x.reduce((a, b) => a + b) / x.length : undefined; };

  function grafiek(er) {
    const reeks = Array.from({ length: dagen }, (_, i) => { const d = new Date(); d.setDate(d.getDate() - (dagen - 1 - i)); return dagVan(d); }), waarden = reeks.map((d) => er[d]?.[veld]), top = Math.max(veld === "usage" ? 480 : veld === "score" ? 100 : 5, ...waarden.map((x) => x ?? 0)), b = 320 / dagen;
    return `<svg class="gz-grafiek" viewBox="0 0 320 126" role="img" aria-label="${TOON[veld]}, laatste ${dagen} nachten"><line x1="0" y1="110" x2="320" y2="110"/><line x1="0" y1="14" x2="320" y2="14"/>${waarden.map((x, i) => (x === undefined ? "" : `<rect x="${(i * b + b * 0.14).toFixed(1)}" y="${(110 - (96 * x) / top).toFixed(1)}" width="${(b * 0.72).toFixed(1)}" height="${Math.max(1, (96 * x) / top).toFixed(1)}" rx="1.5"><title>${esc(`${kortDag(reeks[i])}: ${schrijf(veld, x)}`)}</title></rect>`)).join("")}<text x="0" y="10">${schrijf(veld, top)}</text><text x="0" y="123">${esc(kortDag(reeks[0]))}</text><text x="320" y="123" text-anchor="end">${esc(kortDag(reeks.at(-1)))}</text></svg>`;
  }
  function toon() {
    const er = bak.alles(), alle = Object.entries(er).sort(([a], [b]) => (a < b ? 1 : -1)), vanaf = new Date(); vanaf.setDate(vanaf.getDate() - dagen + 1); const recent = alle.filter(([d]) => d >= dagVan(vanaf)), per = Math.max(2, Math.floor((schermHoogte() - 470) / 58)), n = Math.max(1, Math.ceil(alle.length / per)); blad = Math.min(blad, n - 1);
    main.innerHTML = `<div class="kop">${knop("terug", "links", "Terug")}<h1>CPAP</h1>${alle.length ? knop("csv", "download", "Bewaren voor een rekenblad") : ""}${knop("import", "upload", "Export van myAir toevoegen")}${knop("erbij", "plus", "Nacht toevoegen")}</div><p class="bezig" role="status" ${bericht ? "" : "hidden"}>${esc(bericht)}</p>
      ${alle.length ? `<div class="gz"><nav class="gz-tabs" data-geen-icoon>${Object.entries(TOON).map(([v, t]) => `<button type="button" data-veld="${v}" aria-pressed="${v === veld}">${t}</button>`).join("")}</nav>${grafiek(er)}
      <dl class="gz-cijfers"><div><dt>Nachten</dt><dd>${recent.length}</dd></div><div><dt>Gemiddeld</dt><dd>${schrijf(veld, gem(recent, veld))}</dd></div><div><dt>Periode</dt><dd><button type="button" class="link" id="periode" style="padding:0;min-height:0">${dagen === 30 ? "30 nachten" : "90 nachten"}</button></dd></div></dl></div>
      <ul class="lijst">${alle.slice(blad * per, (blad + 1) * per).map(([d, x]) => `<li><button type="button" class="regel" data-dag="${d}"><span class="tegel">${icoon("maan")}</span><span><b>${esc(kortDag(d))}</b><small>${esc([x.usage === undefined ? "" : `${uren(x.usage)} uur`, x.ahi === undefined ? "" : `AHI ${getal(x.ahi)}`, x.mask].filter(Boolean).join(" · "))}</small></span></button></li>`).join("")}</ul>
      <div class="bladen" ${n > 1 ? "" : "hidden"}><button type="button" data-blad="-1" ${blad ? "" : "disabled"}>Vorige</button><span class="muted">${blad + 1} van ${n}</span><button type="button" data-blad="1" ${blad < n - 1 ? "" : "disabled"}>Volgende</button></div>`
      : `<ul class="lijst"><li class="leeg">${icoon("maan")}Nog geen nachten. Voeg er een toe, of kies het zip-bestand met je gegevens dat je bij myAir opvraagt.</li></ul>`}`;
    $("#terug").onclick = () => k.naar(""); $("#erbij").onclick = () => bewerk(null); $("#import").onclick = halen; if ($("#csv")) $("#csv").onclick = () => uit(alle);
    main.querySelectorAll("[data-veld]").forEach((b) => { b.onclick = () => { veld = b.dataset.veld; toon(); }; }); main.querySelectorAll("[data-blad]").forEach((b) => { b.onclick = () => { blad += Number(b.dataset.blad); toon(); }; }); main.querySelectorAll("[data-dag]").forEach((b) => { b.onclick = () => bewerk(b.dataset.dag); });
    if ($("#periode")) $("#periode").onclick = () => { dagen = dagen === 30 ? 90 : 30; toon(); };
  }
  const zeg = (t) => { bericht = t; toon(); };
  async function halen() {
    const [f] = await k.kiesBestand({ soorten: ".zip,.csv" }); if (!f) return;
    try {
      if (f.size > 40e6) throw new Error("Dit bestand is te groot voor een export van myAir");
      let tekst; if (/\.zip$/i.test(f.name)) { const zip = Zip.lees(await f.arrayBuffer()), naam = [...zip.delen.keys()].find((n) => /(^|\/)sleep_record\.csv$/i.test(n)); tekst = naam ? await zip.tekst(naam) : ""; } else tekst = await f.text();
      const nieuw = leesMyAir(tekst); if (!nieuw) throw new Error("In dit bestand staan geen nachten van myAir");
      // Wat je zelf al invulde blijft staan.
      const er = bak.alles(), erbij = Object.fromEntries(Object.entries(nieuw).filter(([d]) => !er[d])), n = Object.keys(erbij).length; if (n) await bak.zet(erbij); blad = 0; zeg(n === 1 ? "Eén nacht toegevoegd." : n ? `${n} nachten toegevoegd.` : "Deze nachten had je al.");
    } catch (e) { zeg(e.message); }
  }
  async function uit(alle) {
    try { await k.bewaarBuiten("cpap.csv", csv([["Datum", "Masker", "Gebruik in minuten", "AHI", "Lek", "Maskerscore", "Score", "Keren afgezet"], ...[...alle].reverse().map(([d, n]) => [d, n.mask, n.usage, n.ahi, n.leak95 ?? n.leak, n.seal, n.score, n.off])])); } catch (e) { zeg(e.message); }
  }
  function bewerk(dag) {
    const er = bak.alles(), oud = dag ? er[dag] : {}, laatste = Object.entries(er).sort(([a], [b]) => (a < b ? 1 : -1))[0]?.[1], veldje = (naam, label, max, stap = "1", w = oud[naam]) => `<label>${label}<input type="number" inputmode="decimal" name="${naam}" min="0" max="${max}" step="${stap}" value="${w ?? ""}"></label>`;
    k.venster(`<form><h2>${dag ? kortDag(dag) : "Nacht toevoegen"}</h2><div class="gz-rij"><label ${dag ? "hidden" : ""}>Datum<input type="date" name="dag" required max="${dagVan()}" value="${dag ?? dagVan()}"></label>${veldje("u", "Uren", 24, "1", oud.usage === undefined ? "" : Math.floor(oud.usage / 60))}${veldje("m", "Minuten", 59, "1", oud.usage === undefined ? "" : oud.usage % 60)}${veldje("ahi", "AHI", 999, "0.01")}${veldje("leak95", "Lek", 999, "0.01")}${veldje("seal", "Maskerscore tot 20", 20)}${veldje("score", "Score tot 100", 100)}<label>Masker<input name="mask" maxlength="64" autocomplete="off" value="${esc(oud.mask ?? laatste?.mask ?? "")}"></label></div><p class="fout" role="alert"></p>
      <div class="rij">${dag ? knop("wis", "prullenbak", "Nacht verwijderen", "danger") : ""}<button type="button" class="grow" data-dicht>Annuleren</button><button class="primary grow">Opslaan</button></div></form>`);
    const f = $("form", k.dialoog);
    k.formulier(f, async (e) => {
      const g = (n) => (e[n].value === "" ? undefined : Number(e[n].value)), d = e.dag.value; if (!dag && er[d]) throw new Error("Deze nacht staat er al. Tik hem aan in de lijst om hem te wijzigen.");
      const usage = g("u") === undefined && g("m") === undefined ? undefined : (g("u") ?? 0) * 60 + (g("m") ?? 0), n = nacht({ ...oud, usage, ahi: g("ahi"), leak95: g("leak95"), seal: g("seal"), score: g("score"), mask: e.mask.value }); if (!n) throw new Error("Vul minstens één meting in");
      await bak.zet({ [d]: n }); k.sluitVenster(); zeg("");
    });
    const wis = $("#wis", f); if (wis) wis.onclick = async () => { try { await bak.zet({ [dag]: null }); k.sluitVenster(); zeg(""); } catch (err) { $(".fout", f).textContent = err.message; } };
  }
  return { toon: () => { bericht = ""; toon(); } };
}
export const deel = { id: "cpap", naam: "CPAP", icoon: "maan", soorten: ["cpap"], onderdeel: "cpap", maak };
