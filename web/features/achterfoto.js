import { FOTOS } from "/shared/achterfotos.js";
import { icoon } from "/shared/iconen.js";
import { melding } from "./melding.js";

/**
 * De foto achter de hele app, voor een stijl die daarom vraagt (`achter` in stijl.json). Hij staat in een eigen vlak achter alles en schuift nooit mee.
 *
 * `foto`: zoals hij is, en in het donker gedimd. `foto-donker`: altijd wat gedimd, met witte letters. `foto-tint`: in één kleur, die van je thema. `foto-vak`: niet achter de app maar
 * in het vak van het stuk `zicht`. De opmaak van een stijl mag het vlak kleiner maken of ergens anders zetten; hier kijken we waar het staat, en welke maat van de foto daar past.
 *
 * Op de foto staan letters. Elke foto heeft een kleur die daarbij past (wit of inkt, `letters` in achterfotos.js). Is hij achter een regel te licht of te donker, dan komt daar
 * een zachte schaduw onder: net genoeg om de regel te lezen, en alleen op die plek. De rest van de foto blijft zoals hij is.
 *
 * Kiezen doe je op #meer/foto. Wie niets kiest krijgt een foto die met de dag meeloopt. Een foto van jezelf kan ook (src/eigenfoto.ts): van dit apparaat, of met "Achter de app" bij een foto
 * in Foto's. Die is alleen van jou en komt dus van een ander adres; de cloud zoekt er de kleuren bij, en de rest gaat hetzelfde.
 */
const lineair = (n) => { const s = n / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }, licht = ([r, g, b]) => 0.2126 * lineair(r) + 0.7152 * lineair(g) + 0.0722 * lineair(b);
const WIT = [255, 255, 255];
const contrast = (a, b) => { const [x, y] = [licht(a), licht(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); }, meng = (a, b, deel) => a.map((n, i) => n + (b[i] - n) * deel);
/** Hoe goed een regel te lezen moet zijn (de norm is 4,5 en voor grote letters 3, met wat over), en hoe groot de vakjes zijn waarin we de foto bekijken: ongeveer zo groot als een letter. */
const EIS = 5.4, GROOT = 3.6, VAK = 8, FIJN = 2;

/** Een heel donkere tint van de foto zelf: zo blijft een blauwe lucht blauw waar er schaduw op ligt, in plaats van grijs. */
function diep(kleuren) { const som = [0, 1, 2].map((i) => kleuren.reduce((n, k) => n + k[i], 0) / kleuren.length), laagst = Math.min(...som) * 0.8, kaal = som.map((n) => n - laagst), top = Math.max(1, ...kaal); return kaal.map((n) => Math.round((n / top) * 58)); }
/** Hoeveel schaduw er nodig is om een letter op deze kleur te lezen. Een letter kan half doorzichtig zijn: `dicht`. */
function nodig(k, [letter, dicht], tint, eis) { let a = 0; for (; a < 0.94; a += 0.02) { const grond = meng(k, tint, a); if (contrast(grond, meng(grond, letter, dicht)) >= eis) break; } return a; }

const NAMEN = { matterhorn: "Matterhorn", sherburne: "Lake Sherburne", stenenmeer: "Stil meer", nevelberg: "Nevel", avondrood: "Half Dome", duin: "Duin", quiraing: "Quiraing", pastelzee: "Pastelzee", zonnester: "Eerste licht", sterrennacht: "Sterrennacht", aarde: "De aarde" };
/** De vier van de dag, op volgorde: samen zijn ze het plaatje van "Met de dag mee". */
const DAG = ["ochtend", "dag", "avond", "nacht"].map((d) => FOTOS.find((f) => f.deel === d));
const LICENTIE = "https://creativecommons.org/licenses/by-sa/4.0/deed.nl", beeld = (f, maat) => (f.versie ? `/api/achterfoto/${maat.slice(1) || "pc"}?v=${f.versie}` : `/beelden/achterfotos/${f.id}${maat}.webp`);
/** Zo groot mag een foto zijn die je hier rechtstreeks kiest; via Foto's kan elke foto. */
const MAX = 20 * 1024 ** 2;

function maak({ api, esc }, delen) {
  const app = document.querySelector("#app"), vlak = document.createElement("div"), smal = matchMedia("(max-width: 900px)"); vlak.id = "achterFoto"; vlak.hidden = true; vlak.setAttribute("aria-hidden", "true"); vlak.innerHTML = `<img class="af-klein" alt=""><img class="af-foto" alt="" decoding="async"><i class="af-licht"></i><i class="af-diep"></i>`; document.body.prepend(vlak);
  const [klein, groot] = vlak.children, schaduw = document.createElement("canvas"); vlak.append(schaduw); let staat = "", hoe = null, straks = 0, randen = null, eigen = null;
  groot.onload = () => { vlak.classList.add("klaar"); letters(); };
  /** Welk deel van de dag het is, voor een foto die met de dag meeloopt. */
  const deel = (uur = new Date().getHours()) => (uur < 5 || uur >= 21 ? "nacht" : uur < 9 ? "ochtend" : uur < 17 ? "dag" : "avond");
  /** De foto bij een keuze; zonder keuze een die bij dit deel van de dag past. */
  const van = (id) => (id === "eigen" ? eigen : null) ?? FOTOS.find((f) => f.id === id) ?? FOTOS.find((f) => f.deel === deel());
  const donker = () => getComputedStyle(document.documentElement).colorScheme.includes("dark"), /** Hoe de stijl de foto wil: vol, donker, tint, vak, of null als hij er geen heeft. */ soort = () => { const a = delen.thema.pakket()?.opbouw?.achter; return a?.startsWith("foto") ? a.slice(5) || "vol" : null; };
  /** In het vak van `zicht`, of achter alles. Dat vak wordt opnieuw gemaakt als de opbouw verandert. */
  function plaats() { const thuis = soort() === "vak" ? document.querySelector("#tab-vandaag [data-stuk=zicht]") : document.body; if (thuis ? vlak.parentElement !== thuis : vlak.isConnected) if (thuis) thuis.prepend(vlak); else vlak.remove(); }
  /** Een kleur uit de opmaak, als drie getallen. */
  const getallen = (kleur) => { const t = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d"); t.fillStyle = kleur; t.fillRect(0, 0, 1, 1); return [...t.getImageData(0, 0, 1, 1).data]; };
  /** De foto zoals hij nu op het scherm staat, in vakjes. */
  function bekijk(plaatje, breed, hoog) {
    const doek = document.createElement("canvas"), t = doek.getContext("2d", { willReadFrequently: true }), maat = Math.max(breed / plaatje.naturalWidth, hoog / plaatje.naturalHeight), b = plaatje.naturalWidth * maat, h = plaatje.naturalHeight * maat; doek.width = breed; doek.height = hoog; t.imageSmoothingQuality = "high";
    t.drawImage(plaatje, (breed - b) / 2, (hoog - h) / 2, b, h); const { data } = t.getImageData(0, 0, breed, hoog); const [licht, diep] = hoe.tint ? [...vlak.querySelectorAll("i")].map((el) => getallen(getComputedStyle(el).backgroundColor)) : [];
    return (x, y) => {
      const i = (y * breed + x) * 4, k = [data[i] * hoe.dim, data[i + 1] * hoe.dim, data[i + 2] * hoe.dim]; if (!hoe.tint) return k;
      const grijs = 0.2126 * k[0] + 0.7152 * k[1] + 0.0722 * k[2]; return diep.map((d, n) => 255 - (255 - (grijs * licht[n]) / 255) * (255 - d) / 255); // hetzelfde als de twee lagen in achterfoto.css: eerst maal de lichte kleur, dan de donkere erbij
    };
  }
  /** Kijkt waar er letters op de foto staan (de stijl zegt dat met `--op-foto: ja`) en legt daar schaduw onder waar dat nodig is. Die loopt zo langzaam weg dat je er geen rand aan ziet. Een knop heeft zijn eigen ondergrond en telt niet mee. */
  function leg() {
    if (!vlak.hidden) plaats(); const maat = vlak.getBoundingClientRect(), breed = Math.ceil(maat.width / VAK), hoog = Math.ceil(maat.height / VAK), plaatje = vlak.classList.contains("klaar") ? groot : klein; if (!hoe || vlak.hidden || !breed || !hoog || !plaatje.naturalWidth) return;
    const kleur = bekijk(plaatje, breed * FIJN, hoog * FIJN), regels = [], tekst = document.createRange();
    const los = (el) => getComputedStyle(el).getPropertyValue("--op-foto").trim() === "ja" && !el.closest(".btn:not(.ghost)");
    const inkt = new Map(), inktVan = (el) => { const { color } = getComputedStyle(el); if (!inkt.has(color)) { const [r, g, b, a] = getallen(color); inkt.set(color, [[r, g, b], a / 255]); } return inkt.get(color); };
    const neem = (el, r) => {
      if (!r.width || !r.height || !el.checkVisibility()) return; const x0 = Math.max(0, Math.floor((r.x - maat.x) / VAK)), y0 = Math.max(0, Math.floor((r.y - maat.y) / VAK)), x1 = Math.min(breed, Math.ceil((r.right - maat.x) / VAK)), y1 = Math.min(hoog, Math.ceil((r.bottom - maat.y) / VAK));
      const kleur = inktVan(el); if (x1 > x0 && y1 > y0 && kleur[1] && licht(kleur[0]) > 0.18 === hoe.wit) regels.push([x0, y0, x1, y1, parseFloat(getComputedStyle(el).fontSize) >= 24 ? GROOT : EIS, kleur]); // een letter in de andere kleur staat niet op de foto maar op een vlak
    };
    for (const el of document.querySelectorAll("#app > :is(.bovenbalk, .topbar), .opbouw .stuk")) {
      const loop = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = loop.nextNode(); n; n = loop.nextNode()) if (n.data.trim() && los(n.parentElement)) { tekst.selectNodeContents(n); neem(n.parentElement, tekst.getBoundingClientRect()); }
      for (const teken of el.querySelectorAll("svg")) if (los(teken)) neem(teken, teken.getBoundingClientRect());
    }
    const alle = [];
    /** De plek achter een regel waar hij het slechtst te lezen is: de lichtste bij witte letters, de donkerste bij inkt. Eén los puntje van een paar pixels breed, zoals een mens in de verte, telt al mee. */
    const ergst = ([x0, y0, x1, y1]) => {
      let erg = null, hoeErg = -1;
      for (let y = y0 * FIJN; y < y1 * FIJN; y++) for (let x = x0 * FIJN; x < x1 * FIJN; x++) { const k = kleur(x, y), l = licht(k), e = hoe.wit ? l : 1 - l; if (e > hoeErg) { hoeErg = e; erg = k; } if (x % FIJN === 0 && y % FIJN === 0) alle.push(k); }
      return erg;
    }, onder = regels.map(ergst); if (!alle.length) return;
    const tint = hoe.wit ? diep(alle) : WIT, WEG = Math.min(38, breed * 0.6), dicht = new Float32Array(breed * hoog);
    regels.forEach(([x0, y0, x1, y1, eis, letter], i) => {
      const a = nodig(onder[i], letter, tint, eis); if (!a) return;
      for (let y = Math.max(0, Math.floor(y0 - WEG)); y < Math.min(hoog, y1 + WEG); y++) for (let x = Math.max(0, Math.floor(x0 - WEG)); x < Math.min(breed, x1 + WEG); x++) {
        const ver = Math.min(1, Math.hypot(Math.max(x0 - 1 - x, 0, x - x1), Math.max(y0 - 1 - y, 0, y - y1)) / WEG), hier = a * (1 - ver * ver * (3 - 2 * ver)); if (hier > dicht[y * breed + x]) dicht[y * breed + x] = hier;
      }
    });
    schaduw.width = breed; schaduw.height = hoog; const t = schaduw.getContext("2d"), beeld = t.createImageData(breed, hoog); dicht.forEach((a, i) => beeld.data.set([...tint, Math.round(a * 255)], i * 4)); t.putImageData(beeld, 0, 0);
    document.body.style.setProperty("--foto-tegen", `rgb(${tint.join(" ")})`);
    // De bovenste en de onderste rij, met de schaduw erbij: zo loopt de foto op een telefoon door achter de statusbalk en de knoppen onderaan.
    const rij = (y) => { const som = [0, 0, 0]; for (let x = 0; x < breed; x++) meng(kleur(x * FIJN, y * FIJN), tint, dicht[y * breed + x]).forEach((n, i) => { som[i] += n / breed; }); return `#${som.map((n) => Math.round(n).toString(16).padStart(2, "0")).join("")}`; };
    randen = { boven: maat.top <= 0 && soort() !== "vak" ? rij(0) : null, onder: maat.bottom >= innerHeight && soort() !== "vak" ? rij(hoog - 1) : null }; delen.opbouw.rand();
  }
  const letters = () => { cancelAnimationFrame(straks); straks = requestAnimationFrame(leg); };
  function bij() {
    const wil = soort(), aan = !!wil; app.toggleAttribute("data-foto", aan); vlak.hidden = !aan; if (!aan) { staat = ""; randen = null; return; } vlak.dataset.soort = wil; plaats();
    // Op een telefoon past de hoge foto, behalve als hij maar een deel van het scherm krijgt.
    const f = van(delen.thema.foto()), r = vlak.getBoundingClientRect(), tel = smal.matches && wil !== "vak" && r.width < r.height * 0.8, wit = (tel && f.lettersTel || f.letters) === "wit" || ["donker", "tint"].includes(wil), wie = `${f.id} ${f.versie ?? ""} ${tel} ${donker()} ${wil}`;
    app.dataset.foto = wit ? "wit" : "inkt"; if (wie === staat) return letters(); staat = wie; randen = null; hoe = { wit, tint: wil === "tint", dim: wil === "donker" ? 0.9 : donker() ? 0.62 : 1 };
    const bron = `data:image/webp;base64,${tel ? f.tel : f.pc}`, adres = beeld(f, tel ? "-tel" : ""), s = document.body.style; if (!groot.src.endsWith(adres)) { vlak.classList.remove("klaar"); klein.onload = letters; klein.src = bron; groot.src = adres; } else letters();
    s.setProperty("--foto-inkt", hoe.wit ? "#ffffff" : "#0b1622"); s.setProperty("--foto-dim", String(hoe.dim)); s.setProperty("--foto-klein", `url("${bron}")`);
  }
  for (const wat of ["stijl", "nacht"]) window.addEventListener(wat, bij); smal.addEventListener("change", bij); for (const wat of ["resize", "opfoto", "hashchange"]) window.addEventListener(wat, () => { if (!vlak.hidden) letters(); }); document.fonts.ready.then(letters); document.fonts.addEventListener("loadingdone", () => { if (!vlak.hidden) letters(); }); vlak.addEventListener("transitionend", (e) => { if (e.target === vlak) letters(); });
  // Loopt de foto met de dag mee, dan wisselt hij ook terwijl de app open blijft staan; de kleuren gaan mee.
  let dagdeel = deel(); setInterval(() => { if (vlak.hidden || dagdeel === deel()) return; dagdeel = deel(); if (!delen.thema.foto()) delen.thema.stijlOpnieuw(); }, 60_000);

  // ───────── Kiezen ─────────

  const plek = document.querySelector("#meerFoto");
  const zet = (f) => { eigen = f ? { id: "eigen", ...f } : null; };
  /** De foto van jezelf op de plank: om te kiezen als hij er is, en anders om er een te zoeken. */
  const eigenTegel = (aan) => (eigen ? `<li><button type="button" data-foto="eigen" data-geen-icoon aria-pressed="${aan}"><span class="foto-beeld"><img src="${beeld(eigen, "-klein")}" alt="">${icoon("vink")}</span>Je eigen foto</button></li>`
    : `<li><button type="button" data-zoek data-geen-icoon><span class="foto-beeld foto-leeg">${icoon("upload")}</span>Een eigen foto</button></li>`);
  function teken() {
    const kan = delen.stijlen.metFoto(), keuze = delen.thema.foto(), nu = van(keuze), gekozen = nu.id === keuze ? keuze : "";
    if (!kan) { plek.innerHTML = `<h2>Foto kiezen</h2><p>De stijl die je nu gebruikt heeft geen foto. Kies er een die dat wel heeft, zoals Panorama.</p><p><a class="btn primary" href="#meer/stijl-panorama">Panorama bekijken</a></p>`; return; }
    const tegel = (id, naam, plaatje) => `<li><button type="button" data-foto="${id}" data-geen-icoon aria-pressed="${id === gekozen}"><span class="foto-beeld">${plaatje}${icoon("vink")}</span>${esc(naam)}</button></li>`;
    const eigenRij = gekozen === "eigen" ? `<div class="row foto-eigen"><button type="button" class="ghost" data-zoek>Andere foto</button><button type="button" class="ghost danger" data-weg>Weghalen</button></div>` : "";
    const over = gekozen === "eigen" ? "Alleen jij ziet deze foto." : `${gekozen ? "" : "Wisselt in de ochtend, overdag, 's avonds en 's nachts. "}<span>Foto: ${esc(nu.maker)}.</span>${nu.gelijkDelen ? ` <span>Bijgesneden, <a href="${LICENTIE}" target="_blank" rel="noopener noreferrer">CC BY-SA 4.0</a>.</span>` : ""}`;
    plek.innerHTML = `<h2>Foto kiezen</h2>
      <ul class="foto-plank foto-breed">${tegel("", "Met de dag mee", DAG.map((f) => `<img src="${beeld(f, "-klein")}" alt="" loading="lazy">`).join(""))}${eigenTegel(gekozen === "eigen")}</ul>${eigenRij}
      <ul class="foto-plank">${FOTOS.map((f) => tegel(f.id, NAMEN[f.id], `<img src="${beeld(f, "-klein")}" alt="" loading="lazy">`)).join("")}</ul>
      <p class="muted">${over}${delen.thema.alleenHier() ? " Je keuze geldt alleen op dit apparaat." : ""}</p><input type="file" accept="image/*" hidden aria-label="Een eigen foto">`;
  }
  /** Je eigen foto van dit apparaat. De cloud maakt er drie maten van en zoekt de kleuren erbij; dat duurt een paar tellen. */
  async function breng(bestand) {
    const knop = plek.querySelector(".foto-plank [data-zoek], [data-foto=eigen]"); knop?.setAttribute("aria-busy", "true");
    try {
      if (bestand.size > MAX) throw new Error("Deze foto is groter dan 20 MB. Zet hem in Foto's, open hem daar en kies Achter de app.");
      const r = await fetch("/api/achterfoto", { method: "PUT", headers: { "Content-Type": "application/octet-stream" }, body: bestand }).catch(() => { throw new Error("Er is nu geen verbinding met je cloud. Probeer het straks opnieuw."); }), uit = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(uit.error ?? "Deze foto kon niet worden bewaard."); zet(uit.achterfoto); await delen.thema.kiesFoto("eigen"); teken(); plek.querySelector("[data-foto=eigen]")?.focus({ preventScroll: true });
    } catch (err) { knop?.removeAttribute("aria-busy"); melding(err.message); }
  }
  /** Een foto uit Foto's achter de app. Heeft de stijl die je gebruikt geen foto, dan staat hij klaar voor als je er zo een kiest. */
  async function neem(id) {
    const oud = delen.thema.foto() ?? null; zet((await api(`/api/achterfoto/van/${id}`, { method: "POST" })).achterfoto); await delen.thema.kiesFoto("eigen");
    document.querySelector("#photoDlg").close(); // dan zie je hem, en de melding ligt niet onder het venster
    if (delen.stijlen.metFoto()) melding("Deze foto staat nu achter de app.", oud === "eigen" ? undefined : () => delen.thema.kiesFoto(oud));
    else melding("Je foto staat klaar. Kies nu een stijl met een foto, zoals Panorama.", () => { location.hash = "#meer/stijlen"; }, 12_000, "Stijl kiezen");
  }
  plek.addEventListener("click", async (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if ("zoek" in b.dataset) return plek.querySelector("input[type=file]").click();
    if ("weg" in b.dataset) { b.disabled = true; try { await api("/api/achterfoto", { method: "DELETE" }); await delen.thema.kiesFoto(null); zet(null); teken(); plek.querySelector("[data-foto]").focus({ preventScroll: true }); } catch (err) { b.disabled = false; melding(err.message); } return; }
    const id = b.dataset.foto; await delen.thema.kiesFoto(id || null); teken(); plek.querySelector(`[data-foto="${id}"]`)?.focus({ preventScroll: true });
  });
  plek.addEventListener("change", (e) => { const [f] = e.target.files ?? []; e.target.value = ""; if (f) void breng(f); });
  return { bij, van, zet, neem, randen: () => randen, show: teken };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak };
