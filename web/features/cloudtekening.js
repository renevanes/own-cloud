/**
 * De tekening bij "Waar alles staat" (de kaart staat in cloudkaart.js): dezelfde plekken als de lijst (src/zekerheid), in de stijl van het uitlegfilmpje.
 * Alleen tekenen: er gaan plekken in en er komt SVG uit. Wat er bij een tik gebeurt, regelt zekerheid.js met data-plek (het nummer
 * van de plek), data-mist (wat er nog niet is) en data-meer.
 */
const B = 358, H = 462;
const ROL = { hoofd: "Hoofdserver", reserve: "Reserve", getuige: "Scheidsrechter", kopie: "Back-up", thuis: "Kopie thuis" };
const MIST = { reserve: "Nog geen reserve", getuige: "Nog geen scheidsrechter", kopie: "Nog geen back-up" };
/** Vlak en letters van de badge per rol, in licht en donker hetzelfde. */
const KLEUR = { hoofd: ["#ffd45e", "#2a2100"], reserve: ["#0f6b50", "#ffffff"], getuige: ["#cfe0ff", "#17356b"], kopie: ["#bfe6d7", "#07301f"], thuis: ["#f3dcc3", "#4a2a08"] };
export const ROLLEN = Object.keys(ROL), rolNaam = (p) => (p.opslag ? (p.ander ? "Opslag" : "Je opslag") : p.telefoon ? (p.ander ? "Telefoon van de eigenaar" : "Je telefoon") : ROL[p.soort]), mistNaam = (soort) => MIST[soort];

export const kort = (t, max) => (t.length > max ? `${t.slice(0, Math.max(1, max - 1)).trimEnd()}…` : t);
const kast = `<rect x="-42" y="-50" width="84" height="102" rx="10" class="ct-wit"/>${[0, 1, 2].map((i) => `<rect x="-32" y="${-38 + i * 28}" width="64" height="20" rx="4" class="ct-in"/><rect x="-26" y="${-31 + i * 28}" width="30" height="6" rx="3" class="ct-vol"/><circle cx="22" cy="${-28 + i * 28}" r="3.5" class="ct-lamp"/>`).join("")}`;
const kluis = `<path d="M-36 40h14v10h-14zM22 40h14v10h-14z" class="ct-poot"/><rect x="-46" y="-42" width="92" height="84" rx="11" class="ct-kluis"/><rect x="-37" y="-33" width="74" height="66" rx="6" class="ct-in"/><circle r="17" class="ct-wit"/><path d="M0-17V17M-17 0H17" class="ct-wiel"/><circle r="6" class="ct-in"/>`;
const oog = `<rect x="-27" y="-22" width="54" height="44" rx="9" class="ct-wit"/><path d="M-17 0Q0-17 17 0 0 17-17 0Z" class="ct-in"/><circle r="5.5" class="ct-lamp"/>`;
const huis = `<path d="M-50-2 0-46 50-2" class="ct-dak"/><path d="M-36-10 0-42 36-10V46H-36z" class="ct-wit"/><rect x="-20" y="-4" width="40" height="38" rx="5" class="ct-in"/><path d="M-12 7h24M-12 16h24M-12 25h24" class="ct-streep"/>`;
const telefoon = `<rect x="-37" y="-62" width="74" height="124" rx="13" class="ct-rand"/><rect x="-32" y="-57" width="64" height="114" rx="9" class="ct-wit"/><path d="M-32-48a9 9 0 0 1 9-9H23a9 9 0 0 1 9 9v13h-64z" class="ct-in"/>${[0, 1, 2].map((i) => `<rect x="-25" y="${-26 + i * 17}" width="50" height="12" rx="4" class="ct-regel"/>`).join("")}`;
const kroon = `<circle r="15" class="ct-geel"/><path d="M-8 5v-9l4.500 4 3.500-7 3.500 7 4.500-4v9z" class="ct-donker"/>`;
const kruis = `<circle r="15" class="ct-rood"/><path d="m-6-6 12 12M6-6-6 6" class="ct-kruis"/>`;
const VORM = { hoofd: kast, reserve: kast, getuige: oog, kopie: kluis, thuis: huis };
const leeg = { reserve: `<rect x="-42" y="-50" width="84" height="102" rx="10" class="ct-leeg"/>`, getuige: `<rect x="-27" y="-22" width="54" height="44" rx="9" class="ct-leeg"/>`, kopie: `<rect x="-46" y="-42" width="92" height="84" rx="11" class="ct-leeg"/>` };
/** Waar het kroontje of kruisje zit, en hoe groot de tekening is. */
const HOEK = { hoofd: [38, -48], reserve: [38, -48], getuige: [27, -22], kopie: [42, -38], thuis: [36, -36] };
const schaal = (soort, smal) => (soort === "getuige" ? 0.8 : soort === "hoofd" || soort === "reserve" ? (smal ? 0.72 : 0.86) : soort === "thuis" ? 0.76 : smal ? 0.64 : 0.72);

/** Welke plekken een eigen tekening krijgen. Wat het niet doet staat altijd vooraan, daarna wat het verst van de servers af staat. */
export function verdeel(plekken) {
  const alle = plekken.map((p, nr) => ({ ...p, nr })), van = (...s) => alle.filter((p) => s.includes(p.soort));
  const servers = van("hoofd", "reserve"), getuigen = van("getuige"), thuis = van("thuis")[0], zelfde = (a, b) => a.cloud === b.cloud && a.stad === b.stad && a.land === b.land;
  const dichtbij = (k) => (k.werkt ? 1 : 0) + (servers.some((s) => zelfde(s, k)) ? 1 : 0), kopie = van("kopie").sort((a, b) => dichtbij(a) - dichtbij(b));
  const inBeeld = kopie.length > 2 && thuis ? 1 : 2, rest = kopie.slice(inBeeld), k = kopie.slice(0, inBeeld);
  const onder = !kopie.length ? [{ mist: "kopie" }, ...(thuis ? [thuis] : [])] : rest.length ? (thuis ? [k[0], { meer: rest }, thuis] : [k[0], { meer: rest }, k[1]]) : [...k, ...(thuis ? [thuis] : [])];
  // Eén server in beeld is altijd de hoofdserver; bij meer dan drie gaan de hoofdserver en wat stuk is voor.
  const top = servers.length > 3 ? [...servers].sort((a, b) => (b.soort === "hoofd") - (a.soort === "hoofd") || a.werkt - b.werkt).slice(0, 3) : servers;
  return { boven: servers.length === 1 ? [...top, { mist: "reserve" }] : top, getuige: getuigen.find((g) => !g.werkt) ?? getuigen[0] ?? (servers.length === 2 ? { mist: "getuige" } : null), getuigen: getuigen.length, onder };
}

const land = (cc) => new Intl.DisplayNames("nl-NL", { type: "region" }).of(cc);
/** De plaats van een plek, en [plaats, bedrijf] voor onder de tekening. */
export const plaatsVan = (p) => p.stad ?? (p.land ? land(p.land) : p.naam);
export const waarStaat = (p) => p.telefoon ? ["", ""] : [plaatsVan(p), (p.cloud || p.stad || p.land) && p.naam !== plaatsVan(p) ? p.naam : ""];

/** De hele tekening. `waar(p)` geeft [plaats, bedrijf] als gewone tekst; `esc` maakt die veilig. `vast`: alleen om te bekijken, je kunt niets aantikken; een schermlezer hoort dan in één keer wat erop staat. */
export function tekening(plekken, { waar, esc, vast = false }) {
  const knop = vast ? "" : 'role="button" tabindex="0" ';
  const v = verdeel(plekken), kolommen = (n) => (n === 1 ? [179] : n === 2 ? [84, 274] : [62, 179, 296]);
  const xb = kolommen(v.boven.length), xo = kolommen(v.onder.length), Y = 190, O = 368, midden = v.boven.length === 2, G = v.getuige && (midden ? [179, 154] : [300, 42]);
  const leeft = (p) => p.nr !== undefined && p.werkt, hoofd = v.boven.findIndex((p) => p.soort === "hoofd");
  const lijn = (x, y, x2, y2, soort) => `<path d="M${x} ${y}L${x2} ${y2}" class="ct-lijn ${soort}"/>`, tussen = (a, b) => (a.mist || b.mist ? "ct-weg" : !leeft(a) || !leeft(b) ? "ct-uit" : "");
  let lijnen = "";
  v.boven.forEach((p, i) => { lijnen += lijn(179, 54, xb[i], Y, i === hoofd && p.werkt ? "ct-nu" : p.mist ? "ct-weg" : leeft(p) ? "" : "ct-uit"); });
  v.boven.forEach((p, i) => { if (G) lijnen += lijn(xb[i], Y, G[0], G[1], tussen(p, v.getuige)); else if (i) lijnen += lijn(xb[i - 1], Y, xb[i], Y, tussen(v.boven[i - 1], p)); });
  // Een kopie thuis wordt opgehaald bij de hoofdserver; naar een back-up schrijft wie op dat moment de hoofdserver is.
  v.onder.forEach((o, j) => v.boven.forEach((p, i) => { if (o.soort !== "thuis" || i === hoofd) lijnen += lijn(xb[i], Y, xo[j], O, o.meer ? tussen(p, o.meer[0]) : tussen(p, o)); }));

  const tekst = (x, y, t, soort) => `<text x="${x}" y="${y}" class="${soort}">${esc(t)}</text>`;
  /** Naam met daaronder plaats en bedrijf: op één regel als dat past, anders op twee. */
  const bij = (x, y, naam, plek, breed) => {
    const regels = plek.filter(Boolean), samen = regels.join(" · "), max = Math.floor(breed / 6.5), r = samen.length <= max ? [samen] : regels.map((t) => kort(t, max));
    return `<rect x="${x - breed / 2}" y="${y - 15}" width="${breed}" height="${r[0] ? 22 + r.length * 16 : 21}" class="ct-achter"/>${tekst(x, y, kort(naam, Math.floor(breed / 7.4)), "ct-naam")}${r.filter(Boolean).map((t, i) => tekst(x, y + 17 + i * 16, t, "ct-waar")).join("")}`;
  };
  const ding = (p, x, y, onder, breed, smal, naam) => {
    const soort = p.mist ?? p.soort, s = schaal(soort, smal), titel = p.mist ? MIST[p.mist] : p.werkt ? naam ?? (p.ander && p.telefoon ? "Telefoon" : rolNaam(p)) : soort === "thuis" ? "Niet bij" : p.telefoon || p.opslag ? "Niet bereikbaar" : "Reageert niet", plek = p.mist ? [] : p.telefoon ? [soort === "thuis" ? "Kopie" : p.ander ? "van de eigenaar" : ""].filter(Boolean) : soort === "thuis" ? [] : waar(p);
    const [kop, onderschrift] = p.mist === "getuige" ? ["Nog geen", ["scheidsrechter"]] : [titel, plek]; // de hele naam past niet tussen de servers
    const teken = p.mist ? "" : !p.werkt ? kruis : soort === "hoofd" ? kroon : "", [hx, hy] = HOEK[soort];
    const zeg = [p.mist ? "" : rolNaam(p), ...plek, p.mist ? MIST[p.mist] : p.werkt ? "" : titel].filter(Boolean).join(", ");
    return `<g ${knop}class="ct-ding${p.mist || p.werkt ? "" : " ct-stuk"}" ${p.mist ? `data-mist="${p.mist}"` : `data-plek="${p.nr}"`} aria-label="${esc(zeg)}"><rect x="${x - breed / 2}" y="${y - 50 * s}" width="${breed}" height="${onder - y + 50 * s + 24}" rx="12" class="ct-raak"/>
      <g transform="translate(${x} ${y}) scale(${s})"><g class="ct-beeld">${p.mist ? leeg[p.mist] : p.telefoon ? `<g transform="scale(${soort === "thuis" ? 0.85 : 0.5})">${telefoon}</g>` : p.opslag ? `<g transform="scale(.62)">${kluis}</g>` : VORM[soort]}</g>${teken ? `<g transform="translate(${hx} ${hy})">${teken}</g>` : ""}</g>${bij(x, onder, kop, onderschrift, breed)}</g>`;
  };
  const smalB = v.boven.length > 2, smalO = v.onder.length > 2, stand = (n, breed) => (n > 2 ? breed : 164);
  const meer = (o, x) => { const n = o.meer.length, stuk = o.meer.some((p) => !p.werkt); return `<g ${knop}class="ct-ding" data-meer="${o.meer.map((p) => p.nr).join()}" aria-label="${n === 1 ? "Nog één back-up" : `Nog ${n} back-ups`}"><circle cx="${x}" cy="${O}" r="25" class="ct-knop${stuk ? " ct-mis" : ""}"/><text x="${x}" y="${O + 6}" class="ct-plus">+${n}</text></g>`; };
  const alles = plekken.map((p) => [rolNaam(p), ...(p.soort === "thuis" ? [] : waar(p))].filter(Boolean).join(", ")).join("; ");
  return `<svg class="ct${vast ? " ct-vast" : ""}" viewBox="0 0 ${B} ${H}" ${vast ? `role="img" aria-label="${esc(alles)}"` : `role="group" aria-label="Tekening van je cloud"`}>${lijnen}
    <g transform="translate(179 52) scale(.7)">${telefoon}</g><text x="212" y="48" class="ct-naam ct-links">Jij</text>
    ${v.boven.map((p, i) => ding(p, xb[i], Y, Y + 64, stand(v.boven.length, 114), smalB)).join("")}
    ${G ? ding(v.getuige, G[0], G[1], G[1] + 38, midden ? 114 : 110, false, v.getuigen > 1 ? `${v.getuigen} scheidsrechters` : null) : ""}
    ${v.onder.map((p, i) => (p.meer ? meer(p, xo[i]) : ding(p, xo[i], O, O + 52, stand(v.onder.length, 114), smalO))).join("")}</svg>`;
}

/** De rol als badge; een tik opent de uitleg van die rol (data-rol, zekerheid.js). */
export const rolBadge = (soort) => `<button type="button" class="ct-badge ct-r-${soort}" data-geen-icoon data-rol="${soort}" aria-label="Uitleg over de rol ${ROL[soort]}">${ROL[soort]}</button>`;
/** Het plaatje bij een rol, op zichzelf. */
export const rolBeeld = (soort) => `<svg class="ct-los" viewBox="${soort === "getuige" ? "-34 -34 68 68" : "-56 -56 112 112"}" aria-hidden="true">${VORM[soort]}</svg>`;

/** Vaste kleuren, net als het filmpje: het toneel is in licht en donker hetzelfde. */
/** De kleuren gaan mee met een stijl die zijn eigen vlak heeft (`--tek…`, web/shared/stijl.js); anders het groen van de film. */
export const TEKENING_CSS = `
.ct { display: block; width: 100%; max-width: 440px; margin: 0 auto; }
.ct-toneel { background: var(--tek, #0a4a37); border-radius: var(--radius-l); overflow: hidden; }
.ct text { font-family: var(--font); fill: #f4fbf8; text-anchor: middle; }
.ct .ct-naam { font-size: 14.5px; font-weight: 600; } .ct .ct-waar { font-size: 13px; fill: var(--tek-zacht, #b9dccf); } .ct .ct-links { text-anchor: start; }
.ct .ct-stad { font-size: 14px; font-weight: 600; fill: var(--tek-diep, #07301f); text-anchor: start; } .ct .ct-rol { font-size: 12.5px; fill: #3c5d51; text-anchor: start; } .ct .ct-plus { font-size: 16px; font-weight: 600; }
.ct-wit, .ct-label { fill: #f4fbf8; } .ct-in { fill: var(--tek-in, #0f5a44); } .ct-vol { fill: var(--tek-licht, #7fd6b5); } .ct-lamp, .ct-geel { fill: #ffd45e; } .ct-rood { fill: #ff7a66; } .ct-donker { fill: #2a2100; } .ct-rand { fill: var(--tek-diep, #07301f); } .ct-regel { fill: #d5e9e1; }
.ct-kluis { fill: var(--tek-licht, #8fc9b3); } .ct-poot { fill: var(--tek-lijn, #5f9c86); } .ct-achter { fill: var(--tek, #0a4a37); } .ct-raak { fill: transparent; }
.ct-wiel { stroke: var(--tek-in, #0f5a44); stroke-width: 3; } .ct-streep { stroke: var(--tek-licht, #7fd6b5); stroke-width: 4; stroke-linecap: round; } .ct-kruis { stroke: #3d0d05; stroke-width: 4; stroke-linecap: round; } .ct-dak { fill: none; stroke: var(--tek-licht, #8fc9b3); stroke-width: 9; stroke-linecap: round; stroke-linejoin: round; }
.ct-leeg { fill: var(--tek, #0a4a37); stroke: var(--tek-lijn, #7fb8a3); stroke-width: 2.5; stroke-dasharray: 7 7; } .ct-knop { fill: var(--tek-in, #115c46); stroke: var(--tek-lijn, #7fb8a3); stroke-width: 1.5; } .ct-knop.ct-mis { stroke: #ff7a66; stroke-width: 3; }
.ct-lijn { fill: none; stroke: var(--tek-lijn, #5fae93); stroke-width: 2.5; stroke-dasharray: 2 8; stroke-linecap: round; } .ct-nu, .ct-spoor { stroke: #ffd45e; } .ct-uit { opacity: .3; } .ct-weg { display: none; } .ct-draad { stroke: #f4fbf8; stroke-width: 1.5; }
.ct-badge { flex: none; min-height: 28px; padding: 3px 11px; border: 0; border-radius: 999px; font-size: 12.5px; font-weight: 600; white-space: nowrap; cursor: pointer; } .ct-los { width: 64px; height: 64px; padding: 8px; border-radius: 14px; background: var(--tek, #0a4a37); }
${Object.entries(KLEUR).map(([r, [vlak, inkt]]) => `.ct-badge.ct-r-${r} { background: ${vlak}; color: ${inkt}; } rect.ct-r-${r} { fill: ${vlak}; } .ct text.ct-r-${r} { fill: ${inkt}; }`).join("\n")}
.ct-pil { cursor: pointer; } .ct-pil text { font-size: 12px; font-weight: 600; } .ct-pil:focus { outline: none; } .ct-pil:focus-visible > rect + rect { stroke: var(--tek-diep, #07301f); stroke-width: 2.5; } .ct-pil-uit { opacity: .75; }
.ck { position: relative; height: calc(100dvh / var(--zoom, 1) - 316px); min-height: 400px; max-height: 720px; margin-bottom: 10px; border-radius: var(--radius-l); background: var(--tek, #0a4a37); }
.ck .ck-laag { position: absolute; inset: 0; width: 100%; height: 100%; max-width: none; pointer-events: none; } .ck-laag :is(.ct-ding, .ct-pil) { pointer-events: auto; } .ck-stip { stroke: var(--tek, #0a4a37); stroke-width: 2; }
.ck .kaart-bron, [data-sec="zekerheid"] .ck .kaart-bron a { color: #f4fbf8; } .ck .kaart-zoom { right: 8px; bottom: 8px; gap: 6px; } .ck .kaart-zoom button { width: 40px; height: 40px; min-height: 0; padding: 0; display: grid; place-items: center; background: #f4fbf8; color: var(--tek, #0a4a37); } .ck .kaart-zoom [hidden] { display: none; }
.ck-om { flex: 1; min-height: 0; display: flex; } .ck-om .ck { flex: 1; } .kaart-dlg .ck { height: auto; max-height: none; margin: 0; border-radius: 0; }
@media (max-width: 900px) { [data-sec="zekerheid"] .ck { margin-inline: -8px; } }
.ct-ding { cursor: pointer; } .ct-vast .ct-ding { cursor: default; } .ct-ding:focus { outline: none; } .ct-ding:focus-visible > :is(.ct-raak, .ct-knop, .ct-label) { stroke: #ffd45e; stroke-width: 3; }
.ct-stuk .ct-beeld { opacity: .4; } .ct-stuk .ct-naam { fill: #ffb3a6; } .ct-stuk .ct-label { fill: #ffe3dd; }
@media (prefers-reduced-motion: no-preference) { .ct-nu { animation: ct-loop 1.2s linear infinite; } @keyframes ct-loop { to { stroke-dashoffset: -10; } } }
`;
