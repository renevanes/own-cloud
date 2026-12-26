import { CITIES, LAND, proj } from "/shared/europe.js";

/**
 * De tekening en de kaart bij "Waar alles staat": dezelfde plekken als de lijst (src/zekerheid), in de stijl van het uitlegfilmpje.
 * Alleen tekenen: er gaan plekken in en er komt SVG uit. Wat er bij een tik gebeurt, regelt zekerheid.js met data-plek (het nummer
 * van de plek), data-mist (wat er nog niet is) en data-meer.
 */
const B = 358, H = 462, OOST = 264;
const ROL = { hoofd: "Hoofdserver", reserve: "Reserve", getuige: "Scheidsrechter", kopie: "Back-up", thuis: "Kopie thuis" };
const MIST = { reserve: "Nog geen reserve", getuige: "Nog geen scheidsrechter", kopie: "Nog geen back-up" };
/** Vlak en letters van de badge per rol, in licht en donker hetzelfde. */
const KLEUR = { hoofd: ["#ffd45e", "#2a2100"], reserve: ["#0f6b50", "#ffffff"], getuige: ["#cfe0ff", "#17356b"], kopie: ["#bfe6d7", "#07301f"], thuis: ["#f3dcc3", "#4a2a08"] };
export const ROLLEN = Object.keys(ROL), rolNaam = (p) => ROL[p.soort], mistNaam = (soort) => MIST[soort];

const kort = (t, max) => (t.length > max ? `${t.slice(0, Math.max(1, max - 1)).trimEnd()}…` : t);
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

/** De hele tekening. `waar(p)` geeft [plaats, bedrijf] als gewone tekst; `esc` maakt die veilig. */
export function tekening(plekken, { waar, esc }) {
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
    const soort = p.mist ?? p.soort, s = schaal(soort, smal), titel = p.mist ? MIST[p.mist] : p.werkt ? naam ?? ROL[soort] : soort === "thuis" ? "Niet bij" : "Reageert niet", plek = p.mist || soort === "thuis" ? [] : waar(p);
    const [kop, onderschrift] = p.mist === "getuige" ? ["Nog geen", ["scheidsrechter"]] : [titel, plek]; // de hele naam past niet tussen de servers
    const teken = p.mist ? "" : !p.werkt ? kruis : soort === "hoofd" ? kroon : "", [hx, hy] = HOEK[soort];
    const zeg = [p.mist ? "" : ROL[soort], ...plek, p.mist ? MIST[p.mist] : p.werkt ? "" : titel].filter(Boolean).join(", ");
    return `<g role="button" tabindex="0" class="ct-ding${p.mist || p.werkt ? "" : " ct-stuk"}" ${p.mist ? `data-mist="${p.mist}"` : `data-plek="${p.nr}"`} aria-label="${esc(zeg)}"><rect x="${x - breed / 2}" y="${y - 50 * s}" width="${breed}" height="${onder - y + 50 * s + 24}" rx="12" class="ct-raak"/>
      <g transform="translate(${x} ${y}) scale(${s})"><g class="ct-beeld">${p.mist ? leeg[p.mist] : VORM[soort]}</g>${teken ? `<g transform="translate(${hx} ${hy})">${teken}</g>` : ""}</g>${bij(x, onder, kop, onderschrift, breed)}</g>`;
  };
  const smalB = v.boven.length > 2, smalO = v.onder.length > 2, stand = (n, breed) => (n > 2 ? breed : 164);
  const meer = (o, x) => { const n = o.meer.length, stuk = o.meer.some((p) => !p.werkt); return `<g role="button" tabindex="0" class="ct-ding" data-meer="${o.meer.map((p) => p.nr).join()}" aria-label="${n === 1 ? "Nog één back-up" : `Nog ${n} back-ups`}"><circle cx="${x}" cy="${O}" r="25" class="ct-knop${stuk ? " ct-mis" : ""}"/><text x="${x}" y="${O + 6}" class="ct-plus">+${n}</text></g>`; };
  return `<svg class="ct" viewBox="0 0 ${B} ${H}" role="group" aria-label="Tekening van je cloud">${lijnen}
    <g transform="translate(179 52) scale(.7)">${telefoon}</g><text x="212" y="48" class="ct-naam ct-links">Jij</text>
    ${v.boven.map((p, i) => ding(p, xb[i], Y, Y + 64, stand(v.boven.length, 114), smalB)).join("")}
    ${G ? ding(v.getuige, G[0], G[1], G[1] + 38, midden ? 114 : 110, false, v.getuigen > 1 ? `${v.getuigen} scheidsrechters` : null) : ""}
    ${v.onder.map((p, i) => (p.meer ? meer(p, xo[i]) : ding(p, xo[i], O, O + 52, stand(v.onder.length, 114), smalO))).join("")}</svg>`;
}

/** De rol als badge; een tik opent de uitleg van die rol (data-rol, zekerheid.js). */
export const rolBadge = (soort) => `<button type="button" class="ct-badge ct-r-${soort}" data-geen-icoon data-rol="${soort}" aria-label="Uitleg over de rol ${ROL[soort]}">${ROL[soort]}</button>`;
/** Het plaatje bij een rol, op zichzelf. */
export const rolBeeld = (soort) => `<svg class="ct-los" viewBox="${soort === "getuige" ? "-34 -34 68 68" : "-56 -56 112 112"}" aria-hidden="true">${VORM[soort]}</svg>`;

/**
 * Dezelfde plekken op de kaart van Europa. Wat in dezelfde stad staat, deelt één label, met per plek de rol als badge. Zonder bekende
 * plek: een lege tekst. `klein` is de lage kaart boven de lijst: zonder cloudbedrijven, met de badges naast elkaar.
 */
export function kaart(plekken, { waar, esc, klein = false }) {
  const HK = klein ? 250 : 430, steden = new Map();
  plekken.forEach((p, nr) => {
    const at = CITIES[p.kaart]; if (!at) return;
    const [plaats, bedrijf] = waar(p), s = steden.get(plaats) ?? steden.set(plaats, { plaats, at: proj(at).map(Number), wat: [], alle: [] }).get(plaats);
    s.alle.push(nr);
    if (!klein || !s.wat.some((w) => w.soort === p.soort && w.werkt === p.werkt)) s.wat.push({ ...p, nr, bedrijf: bedrijf ?? "" });
  });
  const l = [...steden.values()]; if (!l.length) return "";
  const xs = l.map((s) => s.at[0]), ys = l.map((s) => s.at[1]), [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  // Zo ver mogelijk inzoomen, met ruimte voor de labels eromheen.
  const z = Math.min(2.6, 190 / Math.max(1, x1 - x0), (HK - (klein ? 110 : 160)) / Math.max(1, y1 - y0)), dy = HK / 2 - (z * (y0 + y1)) / 2;
  // De kaart houdt in het oosten op: schuif zo ver door dat je die rand niet ziet, zolang alle plekken in beeld blijven.
  const dx = Math.max(B / 2 - (z * (x0 + x1)) / 2, Math.min(B - z * OOST, B - 24 - z * x1));
  const vakken = l.map((s) => { s.x = s.at[0] * z + dx; s.y = s.at[1] * z + dy; return { x: s.x - 9, y: s.y - 9, w: 18, h: 18 }; });
  const over = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  for (const s of l) {
    // Elke badge met zijn plek in het label: naast elkaar op de kleine kaart, anders onder elkaar met het bedrijf erachter.
    let rechts = 10;
    const badges = s.wat.map((p, i) => { const breed = ROL[p.soort].length * 6.9 + 16, x = klein ? rechts : 10; rechts += breed + 5; return { p, breed, x, y: klein ? 26 : 27 + i * 26, ernaast: klein ? "" : p.werkt ? kort(p.bedrijf, 18) : "Reageert niet" }; });
    const w = Math.min(B - 12, Math.max(s.plaats.length * 8 + 20, ...badges.map((b) => b.x + b.breed + (b.ernaast ? 7 + b.ernaast.length * 6.7 : 0) + 10))), h = klein ? 54 : 31 + badges.length * 26;
    Object.assign(s, { badges, w, h });
  }
  // Elk label naast zijn stip. De volgorde maakt uit voor wie de beste plek krijgt, dus we proberen ze allemaal (bij veel steden één).
  const volgordes = (r) => (r.length < 2 ? [r] : r.flatMap((x, i) => volgordes(r.filter((_, j) => j !== i)).map((v) => [x, ...v])));
  const zet = (rij) => {
    const bezet = [...vakken], plek = new Map(); let totaal = 0;
    for (const s of rij) {
      const { w, h } = s; let best = null;
      for (const af of [22, 38, 58, 84]) for (let i = 0; i < 12; i++) {
        const hoek = (i * Math.PI) / 6, x = Math.max(6, Math.min(B - w - 6, s.x + Math.cos(hoek) * (af + w / 2) - w / 2)), y = Math.max(6, Math.min(HK - h - 6, s.y + Math.sin(hoek) * (af + h / 2) - h / 2)), vak = { x: x - 3, y: y - 3, w: w + 6, h: h + 6 };
        const straf = bezet.reduce((t, v) => t + over(vak, v), 0) * 10 + af; if (!best || straf < best.straf) best = { straf, vak, x, y };
      }
      bezet.push(best.vak); plek.set(s, best); totaal += best.straf;
    }
    return { totaal, plek };
  };
  const { plek } = (l.length > 5 ? [l] : volgordes(l)).map(zet).reduce((a, b) => (b.totaal < a.totaal ? b : a));
  const labels = l.map((s) => {
    const { badges, w, h } = s, best = plek.get(s);
    const stuk = s.wat.some((p) => !p.werkt), cx = Math.max(best.x + 10, Math.min(best.x + w - 10, s.x)), cy = Math.max(best.y + 6, Math.min(best.y + h - 6, s.y));
    const zeg = [s.plaats, ...s.wat.map((p) => [ROL[p.soort], p.bedrijf, p.werkt ? "" : "Reageert niet"].filter(Boolean).join(" · "))].join(", ");
    return `<path d="M${s.x} ${s.y}L${cx} ${cy}" class="ct-draad"/><g role="button" tabindex="0" class="ct-ding${stuk ? " ct-stuk" : ""}" data-meer="${s.alle.join()}" aria-label="${esc(zeg)}"><rect x="${best.x}" y="${best.y}" width="${w}" height="${h}" rx="10" class="ct-label"/><text x="${best.x + 10}" y="${best.y + 18}" class="ct-stad">${esc(kort(s.plaats, 40))}</text>${badges.map((b) => (b.ernaast ? `<text x="${best.x + b.x + b.breed + 7}" y="${best.y + b.y + 14.5}" class="ct-rol">${esc(b.ernaast)}</text>` : "")).join("")}</g>
      ${badges.map((b) => `<g role="button" tabindex="0" class="ct-pil${b.p.werkt ? "" : " ct-pil-uit"}" data-rol="${b.p.soort}" aria-label="Uitleg over de rol ${ROL[b.p.soort]}" transform="translate(${best.x + b.x} ${best.y + b.y})"><rect y="-3" width="${b.breed}" height="26" class="ct-raak"/><rect width="${b.breed}" height="20" rx="10" class="ct-r-${b.p.soort}"/><text x="${b.breed / 2}" y="14.5" class="ct-r-${b.p.soort}">${ROL[b.p.soort]}</text></g>`).join("")}`;
  });
  const hoofd = l.find((s) => s.wat.some((p) => p.soort === "hoofd")) ?? l[0];
  return `<svg class="ct" viewBox="0 0 ${B} ${HK}" role="group" aria-label="Kaart van Europa met de plekken van je cloud"><g transform="matrix(${z} 0 0 ${z} ${dx} ${dy})">${LAND.map((d) => `<path d="${d}" class="ct-land"/>`).join("")}</g>
    ${l.filter((s) => s !== hoofd).map((s) => `<path d="M${hoofd.x} ${hoofd.y}L${s.x} ${s.y}" class="ct-lijn ct-spoor"/>`).join("")}${l.map((s) => `<circle cx="${s.x}" cy="${s.y}" r="7" class="${s.wat.some((p) => !p.werkt) ? "ct-rood" : "ct-geel"}"/>`).join("")}${labels.join("")}</svg>`;
}

/** Vaste kleuren, net als het filmpje: het toneel is in licht en donker hetzelfde. */
export const TEKENING_CSS = `
.ct { display: block; width: 100%; max-width: 440px; margin: 0 auto; }
.ct-toneel { background: #0a4a37; border-radius: var(--radius-l); overflow: hidden; }
.ct text { font-family: var(--font); fill: #f4fbf8; text-anchor: middle; }
.ct .ct-naam { font-size: 14.5px; font-weight: 600; } .ct .ct-waar { font-size: 13px; fill: #b9dccf; } .ct .ct-links { text-anchor: start; }
.ct .ct-stad { font-size: 14px; font-weight: 600; fill: #07301f; text-anchor: start; } .ct .ct-rol { font-size: 12.5px; fill: #3c5d51; text-anchor: start; } .ct .ct-plus { font-size: 16px; font-weight: 600; }
.ct-wit, .ct-label { fill: #f4fbf8; } .ct-in { fill: #0f5a44; } .ct-vol { fill: #7fd6b5; } .ct-lamp, .ct-geel { fill: #ffd45e; } .ct-rood { fill: #ff7a66; } .ct-donker { fill: #2a2100; } .ct-rand { fill: #07301f; } .ct-regel { fill: #d5e9e1; }
.ct-kluis { fill: #8fc9b3; } .ct-poot { fill: #5f9c86; } .ct-land { fill: #2f8d6d; stroke: #7fd6b5; stroke-width: .5; stroke-linejoin: round; } .ct-achter { fill: #0a4a37; } .ct-raak { fill: transparent; }
.ct-wiel { stroke: #0f5a44; stroke-width: 3; } .ct-streep { stroke: #7fd6b5; stroke-width: 4; stroke-linecap: round; } .ct-kruis { stroke: #3d0d05; stroke-width: 4; stroke-linecap: round; } .ct-dak { fill: none; stroke: #8fc9b3; stroke-width: 9; stroke-linecap: round; stroke-linejoin: round; }
.ct-leeg { fill: #0a4a37; stroke: #7fb8a3; stroke-width: 2.5; stroke-dasharray: 7 7; } .ct-knop { fill: #115c46; stroke: #7fb8a3; stroke-width: 1.5; } .ct-knop.ct-mis { stroke: #ff7a66; stroke-width: 3; }
.ct-lijn { fill: none; stroke: #5fae93; stroke-width: 2.5; stroke-dasharray: 2 8; stroke-linecap: round; } .ct-nu, .ct-spoor { stroke: #ffd45e; } .ct-uit { opacity: .3; } .ct-weg { display: none; } .ct-draad { stroke: #f4fbf8; stroke-width: 1.5; }
.ct-badge { flex: none; min-height: 28px; padding: 3px 11px; border: 0; border-radius: 999px; font-size: 12.5px; font-weight: 600; white-space: nowrap; cursor: pointer; } .ct-los { width: 64px; height: 64px; padding: 8px; border-radius: 14px; background: #0a4a37; }
${Object.entries(KLEUR).map(([r, [vlak, inkt]]) => `.ct-badge.ct-r-${r} { background: ${vlak}; color: ${inkt}; } rect.ct-r-${r} { fill: ${vlak}; } .ct text.ct-r-${r} { fill: ${inkt}; }`).join("\n")}
.ct-pil { cursor: pointer; } .ct-pil text { font-size: 12px; font-weight: 600; } .ct-pil:focus { outline: none; } .ct-pil:focus-visible > rect + rect { stroke: #07301f; stroke-width: 2.5; } .ct-pil-uit { opacity: .75; }
.ct-ding { cursor: pointer; } .ct-ding:focus { outline: none; } .ct-ding:focus-visible > :is(.ct-raak, .ct-knop, .ct-label) { stroke: #ffd45e; stroke-width: 3; }
.ct-stuk .ct-beeld { opacity: .4; } .ct-stuk .ct-naam { fill: #ffb3a6; } .ct-stuk .ct-label { fill: #ffe3dd; }
@media (prefers-reduced-motion: no-preference) { .ct-nu { animation: ct-loop 1.2s linear infinite; } @keyframes ct-loop { to { stroke-dashoffset: -10; } } }
`;
