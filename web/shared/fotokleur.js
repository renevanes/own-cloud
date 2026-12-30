/** Rekenen aan letters op een foto: hoeveel schaduw een regel nodig heeft om hem te kunnen lezen. Voor de foto achter de app (features/achterfoto.js) en die op het inlogscherm (features/voorkant.js). */
const lineair = (n) => { const s = n / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
export const WIT = [255, 255, 255], licht = ([r, g, b]) => 0.2126 * lineair(r) + 0.7152 * lineair(g) + 0.0722 * lineair(b);
export const meng = (a, b, deel) => a.map((n, i) => n + (b[i] - n) * deel);
const contrast = (a, b) => { const [x, y] = [licht(a), licht(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
/** Hoe goed een regel te lezen moet zijn: de norm is 4,5 en voor grote letters 3, met wat over. */
export const EIS = 5.4, GROOT = 3.6;
/** Een heel donkere tint van de foto zelf: zo blijft een blauwe lucht blauw waar er schaduw op ligt, in plaats van grijs. */
export function diep(kleuren) { const som = [0, 1, 2].map((i) => kleuren.reduce((n, k) => n + k[i], 0) / kleuren.length), laagst = Math.min(...som) * 0.8, kaal = som.map((n) => n - laagst), top = Math.max(1, ...kaal); return kaal.map((n) => Math.round((n / top) * 58)); }
/** Hoeveel schaduw er nodig is om een letter op deze kleur te lezen. Een letter kan half doorzichtig zijn: `dicht`. */
export function nodig(k, [letter, dicht], tint, eis) { let a = 0; for (; a < 0.94; a += 0.02) { const grond = meng(k, tint, a); if (contrast(grond, meng(grond, letter, dicht)) >= eis) break; } return a; }
/** Een kleur uit de opmaak, als vier getallen. */
export const getallen = (kleur) => { const t = Object.assign(document.createElement("canvas"), { width: 1, height: 1 }).getContext("2d"); t.fillStyle = kleur; t.fillRect(0, 0, 1, 1); return [...t.getImageData(0, 0, 1, 1).data]; };
/** Een foto in één kleur: grijs maal `licht`, en `diep` erbij. Hetzelfde als de twee lagen in achterfoto.css en voorkant.css. */
export const inKleur = (k, lichtst, donkerst) => { const grijs = 0.2126 * k[0] + 0.7152 * k[1] + 0.0722 * k[2]; return donkerst.slice(0, 3).map((d, n) => 255 - (255 - (grijs * lichtst[n]) / 255) * (255 - d) / 255); };
