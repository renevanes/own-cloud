/** Hoe sterk is een wachtwoord, welke moeten anders, en een nieuw wachtwoord maken. Alles op het apparaat; er gaat niets naar buiten. */

/** Veelgebruikte wachtwoorden en woorden, in kleine letters en zonder cijfers en tekens eromheen. */
const BEKEND = new Set(("password passw0rd wachtwoord welkom welcome geheim secret qwerty azerty qwertz letmein admin administrator root login iloveyou monkey dragon football voetbal baseball master sunshine princess shadow superman batman trustno hello hallo abc test test123 "
  + "gebruiker user changeme default zomer winter lente herfst summer spring autumn ajax feyenoord psv nederland holland amsterdam rotterdam liefde schatje pasword passwort motdepasse starwars pokemon minecraft google").split(" "));
const RIJEN = ["abcdefghijklmnopqrstuvwxyz", "01234567890", "qwertyuiop", "asdfghjkl", "zxcvbnm", "azertyuiop"];
const naast = (a, b) => RIJEN.some((r) => { const i = r.indexOf(a); return i >= 0 && (r[i + 1] === b || (i > 0 && r[i - 1] === b)); });

/** Geschatte sterkte in bits. Herhaling en reeksen (abc, 123, qwerty) tellen voor een kwart, een bekend wachtwoord bijna niet. */
export function bits(w) {
  if (!w) return 0;
  const klein = w.toLowerCase(), kern = klein.replace(/^[^a-z]+|[^a-z]+$/g, "").replace(/[0134@$]/g, (c) => ({ 0: "o", 1: "i", 3: "e", 4: "a", "@": "a", $: "s" })[c]);
  if (BEKEND.has(klein) || (kern.length >= 3 && BEKEND.has(kern) && w.length - kern.length <= 6)) return 10;
  const cijfers = /^\d+$/.test(w), soorten = (/[a-z]/.test(w) ? 26 : 0) + (/[A-Z]/.test(w) ? 26 : 0) + (/\d/.test(w) ? 10 : 0) + (/[^a-zA-Z0-9]/.test(w) ? 33 : 0);
  let lengte = 0; for (let n = 0; n < klein.length; n++) lengte += n && (klein[n] === klein[n - 1] || naast(klein[n - 1], klein[n])) ? 0.25 : 1;
  const b = lengte * Math.log2(Math.max(soorten, 2)) - (/(19|20)\d\d/.test(w) ? 6 : 0);
  return Math.max(0, cijfers ? Math.min(b, lengte * 3.32) : b);
}
/** 0 = heel zwak … 4 = heel sterk. */
export const score = (w) => { const b = bits(w); return b < 28 ? 0 : b < 36 ? 1 : b < 60 ? 2 : b < 80 ? 3 : 4; };
export const STERKTE = ["Heel zwak", "Zwak", "Redelijk", "Sterk", "Heel sterk"];

const DAG = 864e5;
/**
 * Welke logins aandacht vragen: { zwak, dubbel, oud }. Dubbel = hetzelfde wachtwoord bij verschillende accounts; staat hetzelfde
 * account (naam en gebruiker) er twee keer in, dan telt dat één keer. oudDagen 0 = niet op leeftijd letten.
 */
export function nakijken(logins, { oudDagen = 365, dubbel = true, nu = Date.now() } = {}) {
  const met = logins.filter((i) => i.wachtwoord), wie = new Map(), uit = { zwak: [], dubbel: [], oud: [] };
  for (const i of met) { if (!wie.has(i.wachtwoord)) wie.set(i.wachtwoord, new Set()); wie.get(i.wachtwoord).add(`${i.naam.trim()}\n${(i.gebruiker ?? "").trim()}`.toLowerCase()); }
  for (const i of met) {
    if (score(i.wachtwoord) <= 1) uit.zwak.push(i);
    if (dubbel && wie.get(i.wachtwoord).size > 1) uit.dubbel.push(i);
    if (oudDagen && i.wwSinds && nu - i.wwSinds > oudDagen * DAG) uit.oud.push(i);
  }
  return uit;
}

// ───────── Maken ─────────

const LETTERS = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ", CIJFERS = "23456789", LIJKT = { letters: "loIO", cijfers: "01" };
/** Welke leestekens: sommige websites weigeren de moeilijke. */
export const TEKENS = { alle: "!#$%&*+-=?@_", simpel: "-_.!", geen: "" };
export const MIN_LENGTE = 8, MAX_LENGTE = 64;
/** Eén willekeurig teken; de rest van de deling gaat weg, anders komt het begin van de rij vaker voor. */
const eentje = (rij) => { const b = new Uint32Array(1), top = 2 ** 32 - (2 ** 32 % rij.length); do crypto.getRandomValues(b); while (b[0] >= top); return rij[b[0] % rij.length]; };
/** Een nieuw wachtwoord, met van elke gekozen soort minstens één teken. */
export function maak({ lengte = 20, cijfers = true, tekens = "alle", lijkend = false } = {}) {
  const n = Math.min(MAX_LENGTE, Math.max(MIN_LENGTE, Math.round(lengte) || 20)), soorten = [LETTERS + (lijkend ? LIJKT.letters : ""), cijfers ? CIJFERS + (lijkend ? LIJKT.cijfers : "") : "", TEKENS[tekens] ?? ""].filter(Boolean), alles = soorten.join("");
  for (;;) {
    const w = Array.from({ length: n }, () => eentje(alles)).join("");
    if (/[a-z]/.test(w) && /[A-Z]/.test(w) && soorten.every((s) => [...w].some((c) => s.includes(c)))) return w;
  }
}
