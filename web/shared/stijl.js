// taal: niet vertalen (alleen namen van kleuren en getallen; hoe een thema heet staat in web/features/thema.js)
/**
 * Thema's: van een keuze ({ thema, skin, kleur, tint, hoeken, letter }) de waarden voor de ontwerptokens uit tokens.css, voor licht, donker en
 * zwart. Rekent alleen; de keuze zelf bewaart src/thema.ts, web/shared/begin.js zet de waarden op de pagina.
 *
 * Een thema is een tint voor de vlakken (`h` = de plek op de kleurencirkel, `c` = hoe sterk) met een kleur voor knoppen. De helderheid
 * van elk vlak ligt vast, en elke kleur schuift op tot tekst erin overal genoeg afsteekt. Zo is ook een zelfgekozen kleur leesbaar.
 * Een thema erbij: een regel hier, zijn naam in web/features/thema.js en src/thema.ts (test/thema.test.ts vergelijkt ze).
 *
 * Een stijl (in de code: skin) is de vorm van vlakken, knoppen en balken, en past bij elk thema. Een paar staan er in web/shared/skins.css; hier
 * alleen de hoeken die erbij horen. De rest zijn losse pakketten (stijlen/, src/stijlen): hun beschrijving komt mee als `keuze.pakket`, met eigen
 * kleuren en letters. Die kleuren gelden bij het thema Standaard; kiest iemand een thema, dan krijgt de stijl die kleuren. Wat iemand zelf kiest gaat
 * altijd voor.
 */
export const THEMAS = {
  standaard: { h: 165, c: 0.25 },
  zee: { h: 232, c: 1, kleur: "#0b6394" },
  bos: { h: 135, c: 1.1, kleur: "#3f6d1d" },
  zand: { h: 72, c: 1.3, kleur: "#a14a14" },
  bes: { h: 355, c: 1, kleur: "#a81e5f", hoeken: "rond" },
  lavendel: { h: 296, c: 1.1, kleur: "#6a45cf", hoeken: "rond" },
  inkt: { h: 0, c: 0, kleur: "#1c1c1c", hoeken: "recht" },
  boek: { h: 88, c: 2, kleur: "#7b3426", letter: "schreef" },
  contrast: { h: 0, c: 0, kleur: "#0a3f9e", letter: "leesbaar", eis: 7 },
};
export const SKINS = { strak: {}, vlak: { hoeken: "rond" }, glas: { hoeken: "rond" }, relief: { hoeken: "rond" }, strip: {}, klassiek: { hoeken: "recht" } };
export const TINTEN = ["thema", "neutraal", "zacht", "vol"], HOEKEN = ["thema", "recht", "gewoon", "rond"], LETTERS = ["thema", "geist", "leesbaar", "schreef", "apparaat"];
export const GROEN = "#0c6b4e";

const LETTER = { leesbaar: '"Atkinson Hyperlegible Next", system-ui, sans-serif', schreef: '"Source Serif 4", Georgia, serif', apparaat: "system-ui, sans-serif" };
/** `knop` en `vak` staan in de opmaak met een eigen standaard erbij: `var(--hoek-knop, 10px)`. */
const HOEK = { recht: { s: 2, m: 3, l: 4, knop: 3, vak: 4 }, rond: { s: 14, m: 18, l: 26, knop: 20, vak: 24 } };

// ───────── Kleuren ─────────

export const lees = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
export const schrijf = (c) => `#${c.map((n) => Math.round(Math.min(255, Math.max(0, n))).toString(16).padStart(2, "0")).join("")}`;
export const meng = (a, b, deel) => a.map((n, i) => n + (b[i] - n) * deel);
const lineair = (n) => { const s = n / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
const licht = (hex) => { const [r, g, b] = lees(hex).map(lineair); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
/** Hoe sterk twee kleuren van elkaar afsteken, zoals WCAG het rekent. */
export const contrast = (a, b) => { const [x, y] = [licht(a), licht(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
const WIT = [255, 255, 255], ZWART = [0, 0, 0];

/** Oklch naar #rrggbb. In deze kleurruimte ziet dezelfde helderheid er bij elke tint even licht uit. Wat een scherm niet kan, wordt fletser. */
export function oklch(l, c, h) {
  const a = c * Math.cos((h * Math.PI) / 180), b = c * Math.sin((h * Math.PI) / 180);
  const [L, M, S] = [l + 0.3963377774 * a + 0.2158037573 * b, l - 0.1055613458 * a - 0.0638541728 * b, l - 0.0894841775 * a - 1.291485548 * b].map((n) => n ** 3);
  const rgb = [4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S, -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S, -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S];
  if (c > 0.001 && rgb.some((n) => n < -0.0005 || n > 1.0005)) return oklch(l, c * 0.94, h);
  return schrijf(rgb.map((n) => 255 * (n <= 0.0031308 ? 12.92 * n : 1.055 * n ** (1 / 2.4) - 0.055)));
}
/** Andersom: helderheid, sterkte en plek op de kleurencirkel. Zonder zichtbare tint is de sterkte 0. */
export function naarOklch(hex) {
  const [r, g, b] = lees(hex).map(lineair);
  const [L, M, S] = [0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b, 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b, 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b].map(Math.cbrt);
  const x = 1.9779984951 * L - 2.428592205 * M + 0.4505937099 * S, y = 0.0259040371 * L + 0.7827717662 * M - 0.808675766 * S, c = Math.hypot(x, y);
  return { l: 0.2104542553 * L + 0.793617785 * M - 0.0040720468 * S, c: c < 0.02 ? 0 : c, h: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360 };
}

/**
 * De kleur zoals hij op al deze vlakken leesbaar is, ook op zijn eigen zachte vlak (`deel` ervan op het papier): op licht zo nodig donkerder, in
 * het donker lichter. De tint blijft. Wat al goed is, blijft precies zo.
 */
function leesbaar(hex, vlakken, donker, eis, deel) {
  const k = naarOklch(hex), papier = lees(vlakken[0]), begin = donker ? Math.max(k.l, k.c ? 0.74 : 0.9) : k.l, c = donker ? Math.min(k.c, 0.14) : k.c; let uit;
  for (let l = begin; l >= 0 && l <= 1; l += donker ? 0.01 : -0.01) {
    const kleur = l === k.l && c === k.c ? hex : oklch(l, c, k.h);
    uit = { kleur, zacht: schrijf(meng(papier, lees(kleur), deel)), inkt: donker ? schrijf(meng(lees(kleur), ZWART, 0.86)) : "#ffffff" };
    if ([...vlakken, uit.zacht, uit.inkt].every((v) => contrast(kleur, v) >= eis)) break;
  }
  return uit;
}

// ───────── De tokens ─────────

/** Helderheid en tint van elk vlak: [helderheid, tint]. De helderheid is die van tokens.css, dus alles steekt af zoals daar. */
const VLAKKEN = {
  licht: { panel: [0.993, 0.003], bg: [0.966, 0.011], sunk: [0.947, 0.016], line: [0.916, 0.02], text: [0.2, 0.018], muted: [0.485, 0.028] },
  donker: { panel: [0.215, 0.017], bg: [0.172, 0.015], sunk: [0.26, 0.02], line: [0.305, 0.022], text: [0.945, 0.008], muted: [0.72, 0.02] },
  zwart: { panel: [0.165, 0.013], bg: [0, 0], sunk: [0.215, 0.017], line: [0.28, 0.02], text: [0.945, 0.008], muted: [0.72, 0.02] },
};
/** Hoog contrast: zuiver zwart en wit, en lijnen die je echt ziet. */
const SCHERP = {
  licht: { panel: "#ffffff", bg: "#ffffff", sunk: "#eeeeee", line: "#757575", text: "#000000", muted: "#404040" },
  donker: { panel: "#000000", bg: "#000000", sunk: "#1c1c1c", line: "#8f8f8f", text: "#ffffff", muted: "#d0d0d0" },
};
const SEIN = { licht: { warn: "#9a5b00", danger: "#c0342a" }, donker: { warn: "#e9ae4b", danger: "#f28479" } };

function kleuren(soort, { h, c, eis = 4.5 }, knop) {
  // In het donker valt een tint veel sterker op, een warme vooral.
  const donker = soort !== "licht", sterk = donker ? Math.sqrt(c) * 0.75 : c, v = eis > 4.5 ? SCHERP[donker ? "donker" : "licht"] : Object.fromEntries(Object.entries(VLAKKEN[soort]).map(([k, [l, t]]) => [k, oklch(l, t * sterk, h)]));
  const vlakken = [v.panel, v.bg, v.sunk], deel = donker ? 0.18 : 0.12, a = leesbaar(knop, vlakken, donker, eis, deel), sein = SEIN[donker ? "donker" : "licht"], uit = {};
  for (const [k, w] of Object.entries(v)) uit[`--${k}`] = w;
  uit["--accent"] = a.kleur; uit["--accent-ink"] = a.inkt; uit["--accent-soft"] = a.zacht; uit["--trail"] = schrijf(meng(lees(v.panel), lees(a.kleur), 0.42));
  for (const k of ["warn", "danger"]) { const s = leesbaar(sein[k], vlakken, donker, eis, deel); uit[`--${k}`] = s.kleur; uit[`--${k}-soft`] = s.zacht; }
  // Het vlak op het inlogscherm en het beeldmerk houden ook in het donker een volle kleur, met wit erop.
  const vol = leesbaar(knop, ["#ffffff"], false, 4.5, deel).kleur;
  uit["--merk"] = vol; uit["--huis-vlak"] = `linear-gradient(150deg, ${schrijf(meng(lees(vol), WIT, 0.1))}, ${vol} 40%, ${schrijf(meng(lees(vol), ZWART, 0.5))})`;
  return uit;
}

/** De beschrijving van het gekozen pakket, of null bij een stijl die in de app zelf zit. */
const pakketVan = (keuze) => (keuze?.skin && !Object.hasOwn(SKINS, keuze.skin) && keuze.pakket?.id === keuze.skin ? keuze.pakket : null);

/** Wat er geldt: de eigen aanpassing, anders wat bij het thema of de stijl hoort. `huis` is de kleur uit de huisstijl van de cloud. */
export function ingevuld(keuze, huis) {
  const naam = Object.hasOwn(THEMAS, keuze?.thema) ? keuze.thema : "standaard", pakket = pakketVan(keuze), skin = pakket?.id ?? (Object.hasOwn(SKINS, keuze?.skin) ? keuze.skin : "strak");
  const s = pakket ?? SKINS[skin], t = pakket && naam === "standaard" ? pakket.kleur : THEMAS[naam], eigen = (k, lijst) => (lijst.includes(keuze?.[k]) && keuze[k] !== "thema" ? keuze[k] : undefined);
  const kleur = keuze?.kleur === "huis" ? huis ?? GROEN : /^#[0-9a-f]{6}$/.test(keuze?.kleur ?? "") ? keuze.kleur : null;
  return { thema: naam, skin, pakket, vlak: t, kleur: kleur ?? t.kleur ?? huis ?? GROEN, eigenKleur: kleur !== null, tint: eigen("tint", TINTEN), hoeken: eigen("hoeken", HOEKEN) ?? s.hoeken ?? t.hoeken ?? "gewoon", letter: eigen("letter", LETTERS) ?? t.letter ?? (pakket?.letter ? "pakket" : "geist") };
}

const vlakVan = (k) => { if (k.tint === "neutraal") return { h: 0, c: 0 }; if (!k.tint) return k.vlak; const mee = naarOklch(k.kleur); return { h: mee.h, c: !mee.c ? 0 : k.tint === "vol" ? 2.6 : 1.1 }; };
function vorm(k) {
  const r = HOEK[k.hoeken], letter = k.letter === "pakket" ? `"${k.pakket.letter}", "Geist", system-ui, sans-serif` : LETTER[k.letter];
  return { ...(letter ? { "--font": letter } : {}), ...(r ? { "--radius-s": `${r.s}px`, "--radius": `${r.m}px`, "--radius-l": `${r.l}px`, "--hoek-knop": `${r.knop}px`, "--hoek-vak": `${r.vak}px` } : {}) };
}
/** Donker genoeg voor zachte letters erop, dus niet alleen voor wit. */
function donkerGenoeg(hex) { let k = hex; while (contrast(k, "#ffffff") < 7) k = schrijf(meng(lees(k), ZWART, 0.06)); return k; }
/**
 * De kleuren die alleen een los pakket heeft: het vlak bovenaan (`--held`, met de letters erop) en een tweede kleur voor wat er in een tekening uitspringt.
 * Bij een ander thema of een eigen kleur schuiven die mee.
 */
function kleurenBij(soort, k, uit) {
  if (!k.pakket) return uit;
  const { held, kleur: { tweede } } = k.pakket, eigen = k.thema === "standaard" && !k.eigenKleur, basis = naarOklch(k.kleur), donker = soort !== "licht", scherp = THEMAS[k.thema].eis > 4.5;
  if (held) uit["--held"] = held === "kleur" ? donkerGenoeg(donker ? schrijf(meng(lees(uit["--merk"]), ZWART, 0.22)) : uit["--merk"]) : oklch(donker ? held.l * 0.8 : held.l, basis.c ? held.c : 0, basis.h);
  if (held) uit["--held-inkt"] = "#ffffff";
  if (k.pakket.boven) uit["--rand"] = uit["--held"]; // de statusbalk van de telefoon (begin.js, Rand.java)
  if (held) uit["--held-zacht"] = scherp ? "#ffffff" : schrijf(meng(lees(uit["--held"]), lees(oklch(0.97, basis.c ? 0.03 : 0, basis.h)), 0.8));
  // Voor de tekening en de kaart van je cloud (features/cloudtekening.js): dat vlak met lichtere en donkerdere tinten ervan.
  const vlak = lees(uit["--held"] ?? oklch(donker ? 0.24 : 0.29, basis.c ? 0.014 : 0, k.vlak.h ?? 0)), tint = (naar, deel) => schrijf(meng(vlak, naar, deel));
  Object.assign(uit, { "--tek": schrijf(vlak), "--tek-in": tint(WIT, 0.09), "--tek-lijn": tint(WIT, 0.5), "--tek-licht": tint(WIT, 0.6), "--tek-zacht": tint(WIT, 0.76), "--tek-land": tint(WIT, 0.4), "--tek-diep": tint(ZWART, 0.5) });
  // Wat eruit springt is lichter dan dat vlak, met verschil genoeg om het te zien.
  let l = donker ? 0.74 : 0.62; const springt = () => oklch(l, Math.min(basis.c, 0.17), basis.h); while (held && l < 0.9 && contrast(springt(), uit["--held"]) < 2.5) l += 0.02;
  uit["--tweede"] = eigen && tweede ? tweede : springt();
  return uit;
}
const maak = (soort, k) => kleurenBij(soort, k, kleuren(soort, { ...vlakVan(k), eis: THEMAS[k.thema].eis }, k.kleur));

/**
 * De tokens voor deze keuze, of null als alles standaard is: dan gelden tokens.css en de huisstijl van de cloud zoals altijd. Koos iemand bij
 * Standaard alleen andere hoeken of letters, dan blijven de kleuren er ook af.
 */
export function maakStijl(keuze, huis) {
  const k = ingevuld(keuze, huis), samen = vorm(k), metKleur = !!k.pakket || k.thema !== "standaard" || k.eigenKleur || !!k.tint;
  if (!metKleur && !Object.keys(samen).length && k.skin === "strak") return null;
  return { ...(k.skin === "strak" ? {} : { skin: k.skin }), ...(k.pakket ? { blad: `${k.pakket.pad}/stijl.css` } : {}), ...(k.pakket?.stand ? { stand: k.pakket.stand } : {}), ...Object.fromEntries(["licht", "donker", "zwart"].map((soort) => [soort, { ...(metKleur ? maak(soort, k) : {}), ...samen }])) };
}
/** Een thema in het klein, los van wat er nu geldt: dus ook Standaard met alle kleuren, letters en hoeken erbij. */
export const voorbeeld = (keuze, soort, huis) => { const k = ingevuld(keuze, huis); return { ...maak(soort, k), "--font": '"Geist", system-ui, sans-serif', "--radius-s": "8px", "--radius": "12px", "--hoek-knop": "10px", ...vorm(k) }; };
