import { icoon } from "/shared/iconen.js";
import { HELE_FOTO, goedeVorm, naarSchuin, rechtzetten, velMaat, vindPapier, vindVlak } from "./scanbeeld.js";
import { vergroten } from "/shared/vergroten.js";
import { SCHEEF, gradenVan, scheefHoeken, vanzelf } from "./fotorekenen.js";

/**
 * Een foto rechttrekken, stukken zwart maken, bijsnijden, draaien, spiegelen en lichter of kleuriger maken. Bij Foto's bewaar je alleen wat er moet
 * gebeuren (het recept, zie src/photos/beeld.ts); het origineel blijft zoals het is en is altijd terug te zetten. Een plaatje in Bestanden krijgt een
 * nieuwe versie (src/bestanden/plaatjes.ts). `open` is voor Foto's, `openBestand` voor Bestanden.
 *
 * Zwarte vlakken en de vier hoeken om recht te trekken staan in delen van het origineel; `basis` past die toe op het voorbeeld.
 * De uitsnede staat, net als bij de server, in delen van de foto die dan overblijft, voordat hij gedraaid is. `naarScherm` en `naarFoto` rekenen om.
 */
const LEEG = { zwart: [], recht: null, snij: [0, 0, 1, 1], spiegel: false, draai: 0, licht: 0, contrast: 0, kleur: 0 };
const SCHUIVEN = [["licht", "Licht"], ["contrast", "Contrast"], ["kleur", "Kleur"]];
/** Breed gedeeld door hoog, liggend. De maten van een pas en een paspoort staan vast (ISO 7810: ID-1 en ID-3). */
const VORMEN = [[0, "Vrij"], [1, "Vierkant"], [4 / 3, "4 bij 3"], [3 / 2, "3 bij 2"], [16 / 9, "16 bij 9"], [Math.SQRT2, "A4"], [85.6 / 54, "Pas of rijbewijs"], [125 / 88, "Paspoort"], [45 / 35, "Pasfoto"]];
const KLEINST = 0.05, VOORBEELD = 2048, MAX_TERUG = 60;
const paren = (v) => [0, 2, 4, 6].map((i) => [v[i], v[i + 1]]), kopie = (r) => JSON.parse(JSON.stringify(r)), zelfde = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** Eén rechthoek [x, y, breed, hoog] een kwartslag met de klok mee. */
const kwart = ([x, y, b, h]) => [1 - y - h, x, h, b];
const spiegel = ([x, y, b, h]) => [1 - x - b, y, b, h];
export function naarScherm(r, { draai, spiegel: s }) { if (s) r = spiegel(r); for (let i = 0; i < draai / 90; i++) r = kwart(r); return r; }
export function naarFoto(r, { draai, spiegel: s }) { for (let i = draai / 90; i < 4 && draai; i++) r = kwart(r); return s ? spiegel(r) : r; }

function createFotobewerken({ api }) {
  const dlg = document.createElement("dialog"); dlg.id = "bewerkDlg"; dlg.className = "viewer"; dlg.setAttribute("aria-label", "Foto bewerken"); document.body.append(dlg);
  const $ = (s) => dlg.querySelector(s), klem = (n, min = 0, max = 1) => Math.max(min, Math.min(max, n));
  let r, bron, origineel, breed, hoog, vlak, stand = "", hoeken, verg, vorm = 0, opnieuw = false, kijk = false, terug = [], laatste = null, begin = null, afbreek = null;

  /** Het voorbeeld opnieuw: het origineel, met zwarte vlakken en rechtgetrokken. Tijdens het rechttrekken zelf nog schuin. */
  function basis() {
    const c = $("canvas"), { width, height } = origineel, tussen = Object.assign(document.createElement("canvas"), { width, height }), g = tussen.getContext("2d", { willReadFrequently: true });
    g.drawImage(origineel, 0, 0); g.fillStyle = "#000";
    if (!kijk) for (const v of r.zwart) { g.beginPath(); for (const [x, y] of paren(v)) g.lineTo(x * width, y * height); g.fill(); }
    let uit = g;
    if (r.recht && stand !== "recht" && !kijk) {
      const op = paren(r.recht).map(([x, y]) => [x * width, y * height]), vel = rechtzetten(g.getImageData(0, 0, width, height), op, velMaat(op, { width, height }, VOORBEELD));
      uit = Object.assign(document.createElement("canvas"), { width: vel.width, height: vel.height }).getContext("2d"); uit.putImageData(new ImageData(vel.data, vel.width, vel.height), 0, 0);
    }
    breed = c.width = uit.canvas.width; hoog = c.height = uit.canvas.height; c.getContext("2d").drawImage(uit.canvas, 0, 0);
    if (opnieuw && !kijk && !stand) { opnieuw = false; if (vorm) return zetVorm(vorm); } teken();
  }
  /** Gewoon bewerken (""), de vier hoeken aanwijzen ("recht") of vlakken trekken ("zwart"). */
  function zetStand(s, uitleg) {
    stand = s; dlg.dataset.stand = s; $(".bw-uitleg").textContent = uitleg ?? (s === "zwart" ? "Trek een vlak over wat niemand mag zien. " + bron.bijZwart : "");
    basis();
  }
  function zetTab(t) {
    dlg.dataset.tab = t; for (const b of dlg.querySelectorAll("[role=tab]")) { const aan = b.dataset.naar === t; b.setAttribute("aria-selected", String(aan)); b.tabIndex = aan ? 0 : -1; }
    for (const p of dlg.querySelectorAll("[role=tabpanel]")) p.hidden = p.dataset.paneel !== t; zetStand(t === "zwart" ? "zwart" : "");
  }
  /** Zo was hij: het origineel, zolang je dat aan hebt staan. */
  function zetKijk(aan) { if (kijk === aan) return; kijk = aan; dlg.toggleAttribute("data-kijk", aan); $("[data-kijk-knop]").setAttribute("aria-pressed", String(aan)); basis(); }

  // ───────── Stap terug ─────────

  /** Na elke handeling: is er iets veranderd, dan is dat één stap. */
  function vast() { if (!laatste || zelfde(r, laatste)) return; terug.push(laatste); if (terug.length > MAX_TERUG) terug.shift(); laatste = kopie(r); knoppen(); }
  function stapTerug() { const v = terug.pop(); if (!v) return; r = v; laatste = kopie(r); basis(); }
  function knoppen() { const anders = !zelfde(r, begin); $("[data-stapterug]").disabled = !terug.length; $("[data-bewaar]").disabled = !origineel || !anders; $("[data-nieuw]").disabled = !origineel || zelfde(r, LEEG); }
  const sluit = () => { if (begin && !zelfde(r, begin) && !confirm("Wat je aan deze foto veranderde weggooien?")) return; dlg.close(); };

  // ───────── Rechttrekken ─────────

  function rechttrekken() {
    let uitleg = "Sleep de vier hoeken naar de hoeken van het papier, bord of schilderij.";
    if (r.recht) hoeken = paren(r.recht);
    else {
      const k = Math.min(1, 400 / origineel.width), c = Object.assign(document.createElement("canvas"), { width: Math.max(1, Math.round(origineel.width * k)), height: Math.max(1, Math.round(origineel.height * k)) }), g = c.getContext("2d");
      g.drawImage(origineel, 0, 0, c.width, c.height); const klein = g.getImageData(0, 0, c.width, c.height); let v = vindPapier(klein); if (!v.gevonden) v = vindVlak(klein);
      hoeken = v.hoeken; if (v.gevonden) uitleg = "Gevonden. Klopt het niet, sleep dan de hoeken.";
    }
    hoeken = hoeken.map((p) => [...p]); zetStand("recht", uitleg);
  }
  function klaarMetStand() {
    if (!goedeVorm(hoeken)) { $(".error").textContent = "Deze vier hoeken vormen geen vlak. Zet elke hoek op zijn eigen plek."; return; }
    const nieuw = hoeken.flat(), heel = nieuw.every((n, i) => Math.abs(n - HELE_FOTO.flat()[i]) < 0.005) ? null : nieuw;
    if (!zelfde(heel, r.recht)) { r.recht = heel; heleFoto(); }
    $(".error").textContent = ""; zetStand("");
  }
  /** De uitsnede past niet meer bij wat er nu is: weer de hele foto (in de gekozen verhouding). */
  function heleFoto() { r.snij = [...LEEG.snij]; opnieuw = true; }
  /** Een hoek verslepen of met de pijltjes, in delen van wat je op het scherm ziet. */
  function zetHoek(i, x, y) { hoeken[i] = naarFoto([klem(x), klem(y), 0, 0], r).slice(0, 2); teken(); }

  // ───────── Slepen ─────────

  /** Volg één vinger of de muis. `los` krijgt of het netjes eindigde; komt er een tweede vinger bij, dan breken we af. */
  function volg(e, doel, ga, los) {
    e.preventDefault(); doel.setPointerCapture(e.pointerId); const klaar = (goed) => { afbreek = doel.onpointermove = doel.onpointerup = doel.onpointercancel = null; los?.(goed); if (goed) vast(); };
    afbreek = () => { klaar(false); r = kopie(laatste); teken(); }; doel.onpointermove = ga; doel.onpointerup = () => klaar(true); doel.onpointercancel = afbreek;
  }
  function trek(e) {
    if (kijk || !stand) return sleep(e);
    const doos = $(".bw-foto").getBoundingClientRect(), plek = (m) => [klem((m.clientX - doos.left) / doos.width), klem((m.clientY - doos.top) / doos.height)], doel = $(".bw-vlak");
    const punt = e.target.closest("[data-punt]"), van = plek(e), nieuw = $(".bw-nieuw"); if (stand === "recht" && !punt) return schuifBeeld(e);
    if (punt) { const was = [...hoeken[punt.dataset.punt]]; return volg(e, doel, (m) => zetHoek(Number(punt.dataset.punt), ...plek(m)), (goed) => { if (!goed) hoeken[punt.dataset.punt] = was; }); }
    const vak = (m) => { const nu = plek(m); return [Math.min(nu[0], van[0]), Math.min(nu[1], van[1]), Math.abs(nu[0] - van[0]), Math.abs(nu[1] - van[1])]; }; let v = null;
    volg(e, doel, (m) => { v = vak(m); nieuw.hidden = false; Object.assign(nieuw.style, { left: `${v[0] * 100}%`, top: `${v[1] * 100}%`, width: `${v[2] * 100}%`, height: `${v[3] * 100}%` }); }, (goed) => {
      nieuw.hidden = true; if (!goed || !v || v[2] * vlak.b < 4 || v[3] * vlak.h < 4) return; if (r.zwart.length >= 40) { $(".error").textContent = "Meer dan 40 vlakken kan niet. Trek een groter vlak."; return; }
      const [x, y, b, h] = naarFoto(v, r), op = [[x, y], [x + b, y], [x + b, y + h], [x, y + h]];
      r.zwart = [...r.zwart, (r.recht ? op.map((p) => naarSchuin(paren(r.recht), p)) : op).flat().map((n) => klem(n))]; basis();
    });
  }
  /** Vergroot: met één vinger naast de hoeken schuift de foto. */
  function schuifBeeld(e) { const om = $(".bw-vlak"), s = verg.schaal(), van = [e.clientX / s + om.scrollLeft, e.clientY / s + om.scrollTop]; if (verg.k > 1) volg(e, om, (m) => { om.scrollLeft = van[0] - m.clientX / s; om.scrollTop = van[1] - m.clientY / s; }); }
  function sleep(e) {
    const pak = e.target.closest("[data-hoek]") ?? (verg.k > 1 || kijk || dlg.dataset.tab !== "snij" ? null : e.target.closest(".bw-snij")); if (!pak || kijk) return schuifBeeld(e);
    const hoek = pak.dataset.hoek ?? "", was = naarScherm(r.snij, r), van = [e.clientX, e.clientY], om = $(".bw-vlak"), bij = [om.scrollLeft, om.scrollTop], s = verg.schaal(); // s: grotere letters
    volg(e, $(".bw-snij"), (m) => schuif(was, hoek, ((m.clientX - van[0]) / s + om.scrollLeft - bij[0]) / vlak.b, ((m.clientY - van[1]) / s + om.scrollTop - bij[1]) / vlak.h));
  }

  /** Hoe breed en hoog de foto op het scherm is, na het draaien. */
  const maten = () => (r.draai % 180 !== 0 && !kijk ? [hoog, breed] : [breed, hoog]);
  function teken() {
    const ruimte = $(".bw-vlak"), [B, H] = maten(), nu = kijk ? LEEG : r;
    const maat = Math.max(0.01, Math.min((ruimte.offsetWidth - 48) / B, (ruimte.offsetHeight - 48) / H)) * verg.k, b = B * maat, h = H * maat;
    vlak = { b, h };
    Object.assign($(".bw-foto").style, { width: `${b}px`, height: `${h}px` });
    const img = $(".bw-foto canvas"), c = 1 + nu.contrast / 200;
    Object.assign(img.style, { width: `${breed * maat}px`, height: `${hoog * maat}px`, transform: `translate(-50%, -50%) rotate(${nu.draai}deg)${nu.spiegel ? " scaleX(-1)" : ""}`,
      filter: `brightness(${1 + nu.licht / 200}) contrast(${c}) saturate(${1 + nu.kleur / 100})` });
    const [x, y, sb, sh] = naarScherm(nu.snij, nu);
    Object.assign($(".bw-snij").style, { left: `${x * 100}%`, top: `${y * 100}%`, width: `${sb * 100}%`, height: `${sh * 100}%` });
    if (stand === "recht") {
      const op = hoeken.map((p) => naarScherm([...p, 0, 0], r));
      op.forEach(([px, py], i) => Object.assign($(`[data-punt="${i}"]`).style, { left: `${px * 100}%`, top: `${py * 100}%` })); $(".bw-lijn polygon").setAttribute("points", op.map(([px, py]) => `${px * 100},${py * 100}`).join(" "));
    }
    $("[data-weg]").disabled = !r.zwart.length; $("[data-grijs]").setAttribute("aria-pressed", String(r.kleur === -100)); dlg.toggleAttribute("data-vast", !!vorm); $("[data-kantel]").disabled = !vorm || vorm === 1;
    const g = gradenVan(r.recht, origineel.width, origineel.height), s = $("[name=scheef]"); s.disabled = g === null; s.value = (g ?? 0) * (r.spiegel ? -1 : 1); s.style.setProperty("--vol", `${(Number(s.value) + SCHEEF) / SCHEEF * 50}%`);
    for (const [k] of SCHUIVEN) { const el = $(`[name=${k}]`); el.value = r[k]; el.style.setProperty("--vol", `${(r[k] + 100) / 2}%`); } knoppen();
  }

  // ───────── Uitsnede ─────────

  /** Een hoek, een kant of de hele uitsnede verschuiven, in delen van wat je op het scherm ziet. */
  function schuif(was, hoek, dx, dy) {
    let [x, y, b, h] = was;
    if (!hoek) { x = klem(x + dx, 0, 1 - b); y = klem(y + dy, 0, 1 - h); }
    if (hoek.includes("w")) { const nx = klem(x + dx, 0, x + b - KLEINST); b += x - nx; x = nx; }
    if (hoek.includes("o")) b = klem(b + dx, KLEINST, 1 - x);
    if (hoek.includes("n")) { const ny = klem(y + dy, 0, y + h - KLEINST); h += y - ny; y = ny; }
    if (hoek.includes("z")) h = klem(h + dy, KLEINST, 1 - y);
    if (vorm && hoek) { // de hoek ertegenover blijft staan
      const [B, H] = maten(), v = vorm * H / B, ax = hoek.includes("w") ? was[0] + was[2] : x, ay = hoek.includes("n") ? was[1] + was[3] : y, ruimB = hoek.includes("w") ? ax : 1 - ax, ruimH = hoek.includes("n") ? ay : 1 - ay;
      b = klem(Math.max(b, h * v), KLEINST, Math.min(ruimB, ruimH * v)); h = b / v; x = hoek.includes("w") ? ax - b : ax; y = hoek.includes("n") ? ay - h : ay;
    }
    r.snij = naarFoto([x, y, b, h], r); teken();
  }
  /** Een vaste verhouding: de grootste uitsnede die past, zo dicht mogelijk bij waar je was. 0 is vrij. */
  function zetVorm(v) {
    vorm = v; if (!v) return teken(); const [B, H] = maten(), [x, y, b, h] = naarScherm(r.snij, r), nb = Math.min(1, v * H / B), nh = nb * B / (v * H);
    r.snij = naarFoto([klem(x + b / 2 - nb / 2, 0, 1 - nb), klem(y + h / 2 - nh / 2, 0, 1 - nh), nb, nh], r); teken();
  }
  /** Liggend of staand zoals de uitsnede nu is. */
  function kiesVorm(v) { const [B, H] = maten(), [, , b, h] = naarScherm(r.snij, r); zetVorm(v && b * B < h * H ? 1 / v : v); }
  function draai() { r.draai = (r.draai + 90) % 360; if (vorm) vorm = 1 / vorm; teken(); }

  // ───────── Openen ─────────

  const knop = (data, teken_, naam) => `<button type="button" class="ghost" ${data}>${icoon(teken_)}${naam}</button>`, kaal = (data, teken_, naam) => `<button type="button" class="ghost icoonknop" ${data} aria-label="${naam}" title="${naam}">${icoon(teken_)}</button>`;
  /** `b`: { recept, adres, bijZwart, nieuwNaam, bewaar(recept, nieuw) }. */
  function start(b) {
    bron = b; r = { ...kopie(LEEG), ...b.recept }; begin = kopie(r); laatste = null; origineel = null; breed = 0; stand = ""; vorm = 0; opnieuw = kijk = false; terug = []; afbreek = null; delete dlg.dataset.kijk;
    dlg.innerHTML = `<div class="viewer-bar"><button type="button" class="ghost" data-dicht>Annuleren</button><span class="grow"></span>${kaal("data-stapterug disabled", "terugdraai", "Stap terug")}${kaal('data-kijk-knop aria-pressed="false"', "oog", "Zo was hij")}${kaal("data-nieuw disabled", "kopieer", b.nieuwNaam)}<button type="button" class="primary" data-bewaar disabled>Opslaan</button></div>
      <div class="bw-om"><div class="bw-vlak"><div class="bw-foto" hidden><canvas role="img" aria-label="Foto"></canvas><div class="bw-snij">${[["nw", "Hoek linksboven"], ["n", "Bovenkant"], ["no", "Hoek rechtsboven"], ["o", "Rechterkant"], ["zo", "Hoek rechtsonder"], ["z", "Onderkant"], ["zw", "Hoek linksonder"], ["w", "Linkerkant"]].map(([h, n]) => `<button type="button" data-hoek="${h}" aria-label="${n}, verplaats met de pijltjes"></button>`).join("")}</div><svg class="bw-lijn" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><polygon></polygon></svg>${["Eerste", "Tweede", "Derde", "Vierde"].map((n, i) => `<button type="button" class="bw-punt" data-punt="${i}" aria-label="${n} hoek van het vlak, verplaats met de pijltjes"></button>`).join("")}<div class="bw-nieuw" hidden></div></div></div></div>
      <div class="bw-balk"><p class="error" role="alert"></p><div class="bw-doen"><p class="bw-uitleg" role="status"></p><div class="row"><button type="button" class="ghost" data-weg>${icoon("terugdraai")}Laatste weghalen</button><button type="button" class="ghost" data-heel>Hele foto</button><span class="grow"></span><button type="button" class="primary" data-klaar>Klaar</button></div></div>
      <div class="bw-gewoon"><div role="tabpanel" data-paneel="snij" aria-label="Bijsnijden"><div class="row"><select class="bw-vorm" aria-label="Verhouding">${VORMEN.map(([v, n], i) => `<option value="${i}">${n}</option>`).join("")}</select>${kaal("data-kantel disabled", "wissel", "Liggend of staand")}${knop("data-recht", "scan", "Rechttrekken")}</div><div class="row">${knop("data-draai", "draai", "Draaien")}${knop("data-spiegel", "wissel", "Spiegelen")}${knop("data-terug", "terugdraai", "Origineel")}</div>
      <label class="pf-schuif"><span>Scheef</span><input type="range" name="scheef" min="-${SCHEEF}" max="${SCHEEF}" step="0.5"></label></div>
      <div role="tabpanel" data-paneel="licht" aria-label="Licht en kleur" hidden><div class="row">${knop("data-vanzelf", "zon", "Verbeteren")}${knop('data-grijs aria-pressed="false"', "weergave", "Zwart-wit")}</div>${SCHUIVEN.map(([k, n]) => `<label class="pf-schuif"><span>${n}</span><input type="range" name="${k}" min="-100" max="100" step="5"></label>`).join("")}</div></div>
      <div class="bw-tabs" role="tablist" data-geen-icoon aria-label="Wat wil je doen">${[["snij", "Bijsnijden"], ["licht", "Licht en kleur"], ["zwart", "Zwart maken"]].map(([t, n]) => `<button type="button" role="tab" data-naar="${t}">${n}</button>`).join("")}</div></div>`;
    const img = new Image(), fout = (t) => { $(".error").textContent = t; };
    verg = vergroten($(".bw-vlak"), { inhoud: () => $(".bw-foto"), zet: () => { if (origineel) teken(); }, begin: () => afbreek?.(), kan: () => !!origineel, wiel: true }); $(".bw-om").append(verg.balk);
    $("[data-dicht]").onclick = sluit; $("[data-stapterug]").onclick = stapTerug; $("[data-kijk-knop]").onclick = () => { if (origineel) zetKijk(!kijk); };
    dlg.onclick = dlg.onchange = dlg.onkeyup = vast; const op = (naam, doe) => { $(`[data-${naam}]`).onclick = () => { if (origineel) { zetKijk(false); doe(); } }; };
    op("draai", draai);
    // Spiegelen is wat je op het scherm ziet: ligt de foto op zijn kant, dan hoort er een halve slag bij.
    op("spiegel", () => { r.spiegel = !r.spiegel; if (r.draai % 180) r.draai = (r.draai + 180) % 360; teken(); });
    op("terug", () => { r = kopie(LEEG); vorm = 0; $(".bw-vorm").value = "0"; basis(); });
    op("recht", rechttrekken); op("klaar", klaarMetStand); op("kantel", () => zetVorm(1 / vorm)); $(".bw-vorm").onchange = (e) => { if (origineel) kiesVorm(VORMEN[e.target.value][0]); };
    op("vanzelf", () => { const c = $("canvas"), klein = Object.assign(document.createElement("canvas"), { width: 200, height: 200 }).getContext("2d"), [x, y, b, h] = r.snij; klein.drawImage(c, x * breed, y * hoog, b * breed, h * hoog, 0, 0, 200, 200); const grijs = r.kleur === -100; Object.assign(r, vanzelf(klein.getImageData(0, 0, 200, 200))); if (grijs) r.kleur = -100; teken(); });
    op("grijs", () => { r.kleur = r.kleur === -100 ? 0 : -100; teken(); });
    // Wat je ziet draait mee met de schuif; ligt de foto gespiegeld, dan is dat andersom. Slepen tekent hooguit één keer per beeld.
    let beeld = 0; $("[name=scheef]").oninput = (e) => { zetKijk(false); const g = Number(e.target.value) * (r.spiegel ? -1 : 1); r.recht = g ? scheefHoeken(g, origineel.width, origineel.height) : null; heleFoto(); cancelAnimationFrame(beeld); beeld = requestAnimationFrame(() => { basis(); if (!dlg.querySelector("[name=scheef]:active")) vast(); }); };
    op("weg", () => { r.zwart = r.zwart.slice(0, -1); basis(); }); op("heel", () => { hoeken = HELE_FOTO.map((p) => [...p]); teken(); });
    for (const [k] of SCHUIVEN) $(`[name=${k}]`).oninput = (e) => { r[k] = Number(e.target.value); zetKijk(false); teken(); };
    $(".bw-vlak").onpointerdown = (e) => { if (origineel && !verg.knijpt && !e.button) trek(e); };
    $(".bw-tabs").onclick = (e) => { const t = e.target.closest("[data-naar]"); if (t && origineel) { zetKijk(false); zetTab(t.dataset.naar); } };
    $(".bw-tabs").onkeydown = (e) => { const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (!d) return; const l = [...dlg.querySelectorAll("[role=tab]")], t = l[(l.indexOf(e.target) + d + l.length) % l.length]; t.click(); t.focus(); };
    $(".bw-foto").onkeydown = (e) => {
      const stap = { ArrowLeft: [-0.02, 0], ArrowRight: [0.02, 0], ArrowUp: [0, -0.02], ArrowDown: [0, 0.02] }[e.key], { hoek, punt } = e.target.dataset;
      if (stap && hoek) { e.preventDefault(); schuif(naarScherm(r.snij, r), hoek, ...stap); }
      if (stap && punt) { e.preventDefault(); const [x, y] = naarScherm([...hoeken[punt], 0, 0], r); zetHoek(Number(punt), x + stap[0] / 2, y + stap[1] / 2); }
    };
    const bewaar = async (nieuw) => {
      const l = [$("[data-bewaar]"), $("[data-nieuw]")]; for (const k of l) k.disabled = true; fout("");
      try { await bron.bewaar({ ...r, recht: r.recht ?? undefined }, nieuw); dlg.close(); } catch (err) { fout(err.message); knoppen(); }
    };
    $("[data-bewaar]").onclick = () => bewaar(false); $("[data-nieuw]").onclick = () => bewaar(true);
    if (!dlg.open) dlg.showModal(); zetTabKaal();
    img.onload = () => {
      const k = Math.min(1, VOORBEELD / Math.max(img.naturalWidth, img.naturalHeight)); origineel = Object.assign(document.createElement("canvas"), { width: Math.round(img.naturalWidth * k), height: Math.round(img.naturalHeight * k) }); const g = origineel.getContext("2d");
      g.fillStyle = "#fff"; g.fillRect(0, 0, origineel.width, origineel.height); g.drawImage(img, 0, 0, origineel.width, origineel.height); $(".bw-foto").hidden = false; laatste = kopie(r); zetTab("snij");
    };
    img.onerror = () => fout("Deze foto kan je cloud niet laten zien. Downloaden kan wel.");
    img.src = b.adres;
  }
  const zetTabKaal = () => { dlg.dataset.tab = "snij"; dlg.dataset.stand = ""; };
  dlg.addEventListener("cancel", (e) => { e.preventDefault(); sluit(); });
  addEventListener("resize", () => { if (dlg.open && breed) teken(); });

  /** Een foto uit Foto's. `opgeslagen(nieuw)` komt na het bewaren; bij een nieuwe foto met het nummer ervan. */
  async function open(p, opgeslagen) {
    const { bewerking } = await api(`/api/photos/${p.id}`);
    start({
      recept: bewerking, adres: `/api/photos/${p.id}/beeld?origineel=1`, bijZwart: "Het origineel blijft bewaard, alleen voor jou.", nieuwNaam: "Bewaren als nieuwe foto",
      async bewaar(recept, nieuw) {
        if (nieuw) { const { id } = await api(`/api/photos/${p.id}/kopie`, { method: "POST", body: recept }); return opgeslagen(id); }
        const { bewerkt } = await api(`/api/photos/${p.id}/bewerking`, { method: "PUT", body: recept }); p.bewerkt = bewerkt; opgeslagen();
      },
    });
  }
  /** Een plaatje in Bestanden. `opgeslagen({ id, naam, nieuw })`. De kop zegt welke inhoud je ziet: alleen daarop mag je opslaan. */
  async function openBestand(f, opgeslagen) {
    const antwoord = await fetch(`/api/bestanden/${f.id}/beeld`, { cache: "no-store" }); if (!antwoord.ok) throw new Error((await antwoord.json().catch(() => ({}))).error ?? "Dit bestand kon niet worden opgehaald.");
    const basis = antwoord.headers.get("X-Versie"), adres = URL.createObjectURL(await antwoord.blob()); dlg.addEventListener("close", () => URL.revokeObjectURL(adres), { once: true });
    start({
      recept: {}, adres, bijZwart: "Dit wordt een nieuw bestand; het origineel blijft staan.", nieuwNaam: "Bewaren als nieuw bestand",
      async bewaar(recept, nieuw) { opgeslagen(await api(`/api/bestanden/${f.id}/foto`, { method: "POST", body: { recept, basis, nieuw } })); },
    });
  }
  return { open, openBestand };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createFotobewerken };
