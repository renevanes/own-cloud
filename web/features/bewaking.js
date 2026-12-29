/**
 * Bewaking: hoe druk je cloud het heeft, wanneer hij weg was, wat er gebeurde, en wat je hem nu kunt laten doen. Wat er mis is staat bij
 * Gezondheid; hier zie je het verloop. Dit is het begin van het scherm Bewaking en onderhoud: de blokken Updates (voortgang.js), Op de
 * achtergrond (achtergrond.js) en Wat je cloud zelf doet (vanzelf.js) staan eronder.
 */
import { bytes, tijd } from "/shared/weergave.js";
import { foldSections } from "./fold.js";
import { watErIs } from "./gezondheid.js";

const PER_PAGINA = 6;
const REDEN = { storing: "Storing", bijwerken: "Bijwerken naar een nieuwe versie", herstart: "Zelf opnieuw gestart", slapen: "Je cloud sliep" };
const MATEN = { cpu: "Processor", mem: "Werkgeheugen", schijf: "Schijf", n: "Verzoeken" };
const getal = (n) => Number(n).toLocaleString("nl-NL", { maximumFractionDigits: 2 });
const duur = (ms) => { const m = Math.max(1, Math.round(ms / 60_000)), u = Math.floor(m / 60); return m < 60 ? `${m} ${m === 1 ? "minuut" : "minuten"}` : u < 48 ? `${u} uur${m % 60 ? ` en ${m % 60} min` : ""}` : `${Math.round(u / 24)} dagen`; };
const dagNaam = (d) => new Date(`${d}T12:00`).toLocaleDateString("nl-NL", { day: "numeric", month: "short" });
const kort = (ms) => `${new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "short" })}, ${tijd(ms)}`;

export function createBewaking({ api, esc, section, houdBij }, delen) {
  const root = section("bewaking", "Bewaking"), fold = {}, toon = { storing: PER_PAGINA, log: PER_PAGINA }, grafiek = { maat: "cpu", periode: "dag" };
  let b = null, gezond = null, wacht = 0;
  const $ = (s) => root.querySelector(s);

  // ───────── Stand ─────────
  const meter = (naam, pct, sub, letOp = 80, vol = 90) => `<div class="bewaak-meter"><p><span>${naam} <small>${sub}</small></span><b>${pct == null ? "–" : `${Math.round(pct)}%`}</b></p>
    <div class="kosten-meter ${pct >= vol ? "over" : pct >= letOp ? "bijna" : ""}" role="meter" aria-label="${naam}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct ?? 0)}" ${pct == null ? 'aria-valuetext="Nog niet gemeten"' : ""}>${pct == null ? "" : `<i style="width:${Math.min(100, pct)}%"></i>`}</div></div>`;
  function status() {
    const s = gezond?.summary; if (!s) return "";
    const tekst = s.fail ? (s.fail === 1 ? "Er is één probleem" : `Er zijn ${s.fail} problemen`) : s.warn ? watErIs(s) : "Alles werkt goed";
    return `<a class="meer-status ${s.fail ? "fail" : s.warn ? "warn" : "ok"}" href="#instellingen/gezondheid"><i></i><span class="grow"><b>${tekst}</b><small>Aan sinds ${esc(kort(b.gestart))}, versie ${esc(b.versie)}</small></span></a>`;
  }

  /** Vraagt je cloud iets (vanzelf.js), dan staat dat bovenaan en niet alleen achter een dicht blok. */
  function vraag() {
    const l = delen.vanzelf.vragen(), el = $("#bewaakVraag"); if (!el) return;
    el.innerHTML = l.length ? `<a class="meer-status warn" href="#instellingen/vanzelf"><i></i><span class="grow"><b>${l.length === 1 ? "Je cloud vraagt of iets mag" : `Je cloud vraagt of ${l.length} dingen mogen`}</b><small>${esc(l[0].titel)}</small></span></a>` : "";
  }
  addEventListener("onderhoud", vraag);

  // ───────── Grafiek: steeds één maat, dus één kleur en geen legenda ─────────
  function reeks() {
    const { maat, periode } = grafiek;
    return (periode === "dag" ? b.punten.map((p) => ({ x: p.at, y: p[maat], naam: tijd(p.at) })) : b.dagen.map((d) => ({ x: Date.parse(`${d.dag}T12:00`), y: d[maat], naam: dagNaam(d.dag) }))).filter((p) => p.y != null);
  }
  function tekenGrafiek() {
    const l = reeks(), el = $("#bewaakGrafiek"), pct = grafiek.maat !== "n", w = (y) => (pct ? `${Math.round(y)}%` : getal(y));
    if (l.length < 2) { el.innerHTML = `<p class="muted">${grafiek.periode === "dag" ? "Het verloop verschijnt hier na ongeveer tien minuten." : "Het verloop per dag verschijnt hier vanaf morgen."}</p>`; return; }
    const top = pct ? 100 : rond(Math.max(1, ...l.map((p) => p.y))), van = l[0].x, tot = l.at(-1).x, px = (p) => ((p.x - van) / (tot - van)) * 100, py = (p) => 100 - (p.y / top) * 100;
    // Een gat in de metingen (de cloud was weg) blijft een gat in de lijn.
    const gat = grafiek.periode === "dag" ? 12 * 60_000 : 36 * 3600_000, stukken = [[]];
    l.forEach((p, i) => { if (i && p.x - l[i - 1].x > gat) stukken.push([]); stukken.at(-1).push(`${px(p).toFixed(2)} ${py(p).toFixed(2)}`); });
    const lijn = stukken.map((s) => `M${s.join("L")}${s.length === 1 ? "h0" : ""}`).join(""), vlak = stukken.map((s) => `M${s[0].split(" ")[0]} 100L${s.join("L")}L${s.at(-1).split(" ")[0]} 100Z`).join("");
    const eind = l.at(-1), hoog = l.reduce((a, p) => (p.y > a.y ? p : a)), eenheid = pct ? "" : grafiek.periode === "dag" ? " verzoeken per 5 minuten" : " verzoeken per dag";
    // In de tabel per uur, anders worden het er 288.
    const rijen = grafiek.periode === "dag" ? l.filter((_, i) => (l.length - 1 - i) % 12 === 0) : l;
    el.innerHTML = `<p class="muted">Nu ${w(eind.y)}, hoogste ${w(hoog.y)} (${esc(hoog.naam)})${eenheid ? `.${eenheid[0]}${eenheid[1].toUpperCase()}${eenheid.slice(2)}` : ""}</p>
      <div class="bewaak-plot" tabindex="0" role="img" aria-label="${MATEN[grafiek.maat]}, van ${esc(l[0].naam)} tot ${esc(eind.naam)}. Hoogste ${w(hoog.y)}, nu ${w(eind.y)}. Met de pijltjes lees je elk punt.">
        <span class="as boven">${w(top)}</span><span class="as midden">${w(top / 2)}</span><span class="as onder">${w(0)}</span>
        <div class="veld"><svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path class="raster" d="M0 0H100M0 50H100M0 100H100"/><path class="vlak" d="${vlak}"/><path class="lijn" d="${lijn}"/></svg>
        <i class="eind" style="left:100%;top:${py(eind)}%"></i><i class="draad" hidden></i><div class="tip" role="status" hidden><b></b><span></span></div></div></div>
      <p class="bewaak-x"><span>${esc(l[0].naam)}</span><span>${esc(eind.naam)}</span></p>
      <details class="bewaak-tabel"><summary>Als tabel</summary><table><thead><tr><th>${grafiek.periode === "dag" ? "Tijd" : "Dag"}</th><th>${MATEN[grafiek.maat]}</th></tr></thead><tbody>${rijen.reverse().map((p) => `<tr><td>${esc(p.naam)}</td><td>${w(p.y)}</td></tr>`).join("")}</tbody></table></details>`;
    const plot = el.querySelector(".bewaak-plot"), veld = plot.querySelector(".veld"), draad = plot.querySelector(".draad"), tip = plot.querySelector(".tip");
    let k = l.length - 1;
    const wijs = (i) => {
      k = Math.max(0, Math.min(l.length - 1, i)); const p = l[k], x = px(p);
      draad.hidden = tip.hidden = false; draad.style.left = `${x}%`; tip.style.left = `${x}%`; tip.style.transform = `translateX(${-x}%)`;
      tip.firstChild.textContent = w(p.y); tip.lastChild.textContent = p.naam;
    };
    const weg = () => { draad.hidden = tip.hidden = true; };
    veld.onpointermove = veld.onpointerdown = (e) => { const r = veld.getBoundingClientRect(), doel = van + ((e.clientX - r.left) / r.width) * (tot - van); let i = 0; l.forEach((p, n) => { if (Math.abs(p.x - doel) < Math.abs(l[i].x - doel)) i = n; }); wijs(i); };
    veld.onpointerleave = plot.onblur = weg; plot.onfocus = () => wijs(k);
    plot.onkeydown = (e) => { const s = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (s) { e.preventDefault(); wijs(k + s); } };
  }
  /** Een ronde bovenkant voor de as: 1, 2 of 5 keer een macht van tien. */
  function rond(n) { const m = 10 ** Math.floor(Math.log10(n)); return Math.max(2, [1, 2, 5, 10].map((x) => x * m).find((x) => x >= n)); }

  // ───────── Alles bij elkaar ─────────
  const li = (naam, sub, rechts = "") => `<li><span class="grow">${naam}${sub ? `<small>${sub}</small>` : ""}</span>${rechts}</li>`;
  const lijst = (alle, n, naam, regel, leeg) => (alle.length ? `<ul class="feature-list">${alle.slice(0, n).map(regel).join("")}</ul>${alle.length > n ? `<button type="button" class="ghost" data-meer="${naam}">Meer laten zien</button>` : ""}` : `<p class="muted">${leeg}</p>`);
  const check = (id) => gezond?.checks.find((c) => c.id === id);

  function laten() {
    const bezig = (t) => b.werk.opdrachten.some((o) => o.type === t && o.status !== "failed");
    const knop = (doe, label, uit) => `<button type="button" class="ghost" data-doe="${doe}" ${uit ? "disabled" : ""}>${uit ? "Bezig" : label}</button>`;
    const rij = (naam, c, k) => li(naam, esc(c?.detail ?? ""), k);
    return `<ul class="feature-list">
      ${b.cluster ? rij("Volledige back-up", check("backup.snapshot"), knop("backup", "Nu maken", bezig("snapshot"))) + li("Back-uptest", `${esc(check("backup.drill")?.detail ?? "")} <a href="#instellingen/backuptests">Alle tests bekijken</a>`, knop("test", "Nu testen", bezig("drill"))) : ""}
      ${li("Alles controleren", gezond ? `Laatst om ${esc(tijd(gezond.checkedAt))}` : "", knop("controle", "Nu controleren"))}
      ${b.herstart ? li("Opnieuw starten", "Helpt als je cloud traag is of vastloopt. Hij is dan ongeveer een minuut weg.", knop("herstart", "Herstarten")) : ""}</ul>
      ${b.cluster ? "" : `<p class="muted">Deze cloud draait op één losse server. Back-ups en bijwerken regel je daar zelf.</p>`}`;
  }

  function teken(melding = "", fout = false) {
    const n = b.nu, h = b.bereikbaar, fouten = b.punten.reduce((a, p) => a + p.f, 0), verzoeken = b.punten.reduce((a, p) => a + p.n, 0), ms = verzoeken ? b.punten.reduce((a, p) => a + p.ms * p.n, 0) / verzoeken : 0;
    const sinds = new Date(h.sinds).toLocaleDateString("nl-NL", { day: "numeric", month: "long" }), storingen = b.storingen.filter((s) => s.tot > h.sinds && s.reden !== "slapen").length;
    root.innerHTML = `<h2>Bewaking</h2><p class="form-msg ${fout ? "error" : "ok"}" role="status">${esc(melding)}</p>
      <div id="bewaakVraag"></div>${status()}
      <div class="bewaak-meters">${meter("Processor", n.cpu, `${n.kernen} ${n.kernen === 1 ? "kern" : "kernen"}`, 90, 101)}${meter("Werkgeheugen", n.mem, `van ${bytes(n.memTotaal)}`, 90, 97)}${meter("Schijf", n.schijf, n.schijfVrij == null ? "" : `${bytes(n.schijfVrij)} vrij`)}</div>
      ${b.servers > 1 ? `<p class="muted">Dit is de server die nu het werk doet. De andere zie je bij <a href="#nodes">Servers</a>, en alles over elke server bij <a href="#instellingen/onderdelen">Alle onderdelen</a>.</p>` : ""}
      <h3>Verloop</h3>
      <div class="bewaak-keuze"><select id="bewaakPeriode" aria-label="Periode"><option value="dag">24 uur</option><option value="maand">30 dagen</option></select><select id="bewaakMaat" aria-label="Wat je ziet">${Object.entries(MATEN).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></div><div id="bewaakGrafiek"></div>
      <p class="muted">Laatste 24 uur: ${b.gebruikers.actief} van ${b.gebruikers.totaal} gebruikers actief en ${getal(verzoeken)} verzoeken, waarvan ${getal(fouten)} misgingen.${verzoeken ? ` Een verzoek duurde gemiddeld ${getal(Math.round(ms))} milliseconden.` : ""}</p>
      <h3 data-state="${getal(h.procent)}%">Bereikbaar</h3>
      <p>Je cloud werkte ${getal(h.procent)}% van de tijd sinds ${sinds}${storingen ? `, en was ${storingen} keer weg` : ""}.</p>
      ${lijst(b.storingen, toon.storing, "storing", (s) => li(REDEN[s.reden] ?? "Storing", esc(kort(s.van)), `<b class="kosten-bedrag">${duur(s.tot - s.van)}</b>`), "Nog geen onderbrekingen gezien.")}
      <p class="muted">Dit is gemeten door je cloud zelf. Een storing in de verbinding ernaartoe ziet hij niet; daar let je telefoon op.</p>
      <h3>Nu laten doen</h3>${laten()}
      ${b.logboek.length ? `<h3>Wat er gebeurde</h3>${lijst(b.logboek, toon.log, "log", (r) => li(r.level === "info" ? esc(r.message) : `<b>${esc(r.message)}</b>`, esc(kort(r.ts))), "")}<ul class="feature-list bewaak-links"><li><a href="#instellingen/centraallog">Alles zien in het centrale logboek</a></li></ul>` : ""}`;
    foldSections(root, fold); vraag();
    for (const [id, k] of [["#bewaakPeriode", "periode"], ["#bewaakMaat", "maat"]]) { const s = $(id); s.value = grafiek[k]; s.onchange = () => { grafiek[k] = s.value; tekenGrafiek(); }; }
    tekenGrafiek();
    root.querySelectorAll("[data-meer]").forEach((k) => { k.onclick = () => { toon[k.dataset.meer] += 20; teken(); }; });
    root.querySelectorAll("[data-doe]").forEach((k) => { k.onclick = async () => { k.disabled = true; try { await doe(k.dataset.doe); } catch (e) { teken(e.message, true); } }; });
  }

  // ───────── Nu laten doen ─────────
  async function doe(wat) {
    const fix = (action) => api("/api/health/fix", { method: "POST", body: { action } });
    if (wat === "backup") { await fix("snapshot:run"); return laad("De back-up is gestart. Dat duurt meestal een paar minuten."); }
    if (wat === "test") { await fix("drill:run"); return laad("De test is gestart: je cloud zet zijn back-up terug op een aparte plek en kijkt alles na."); }
    if (wat === "controle") return laad("Alles is opnieuw gecontroleerd.", true);
    if (!confirm("Je cloud is ongeveer een minuut weg voor iedereen die hem gebruikt. Er gaat niets verloren. Nu opnieuw starten?")) return teken();
    const oud = b.gestart; await api("/api/bewaking/herstart", { method: "POST", body: {} });
    teken("Je cloud start opnieuw. Dit scherm werkt zichzelf bij."); root.querySelectorAll("[data-doe]").forEach((k) => { k.disabled = true; });
    const beurt = ++wacht;
    for (let i = 0; i < 60 && beurt === wacht; i++) {
      await new Promise((r) => setTimeout(r, 5000));
      const nu = await api("/api/bewaking").catch(() => null);
      if (nu && nu.gestart > oud + 5000 && beurt === wacht) { if (!root.hidden) await laad("Je cloud is opnieuw gestart."); return; }
    }
    if (beurt === wacht) throw new Error("Je cloud is na vijf minuten nog niet terug. Kijk bij je aanbieder of de server aan staat.");
  }

  async function laad(melding = "", vers = false) {
    const beurt = ++wacht;
    try {
      const [x, g] = await Promise.all([api("/api/bewaking"), api(`/api/health${vers ? "?fresh=1" : ""}`)]);
      if (beurt !== wacht) return;
      b = x; gezond = g; teken(melding);
    } catch (e) { if (beurt === wacht) root.innerHTML = `<h2>Bewaking</h2><p class="error" role="alert">${esc(e.message)}</p>`; }
  }
  // Een back-up of test die loopt: het scherm ziet zelf dat hij klaar is.
  houdBij("bewaking", async (knop) => {
    if (knop) { await laad(); return false; }
    if (!b) return false;
    const nu = (await api("/api/bewaking")).werk;
    if (JSON.stringify(nu) !== JSON.stringify(b.werk)) await laad();
    return nu.opdrachten.some((o) => o.status !== "failed");
  });
  /** Kom je hier langs het menu of een melding over de drukte, dan begin je bij het overzicht en niet bij het blok dat vorige keer open stond. */
  function overzicht() {
    if (!/\/(loopt|bewaking)$/.test(location.hash)) return;
    fold.open = null; for (const d of root.parentElement.querySelectorAll("details.fold[open]")) d.open = false;
  }
  return { show: (name) => { if (name !== "bewaking") return; overzicht(); toon.storing = toon.log = PER_PAGINA; if (!b) root.innerHTML = `<h2>Bewaking</h2><p class="muted">Bezig met laden…</p>`; return laad(); } };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createBewaking, instellingen: (d, naam) => d.show(naam) };
