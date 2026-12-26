/**
 * Het geheim van de kluis: alles versleutelen en openen. Dit draait alleen op het apparaat van de gebruiker (in de app komt
 * het uit de app zelf), en in de tests. Zonder afhankelijkheden: alleen WebCrypto.
 *
 *   hoofdsleutel   32 willekeurige bytes, gemaakt op het apparaat. Verlaat het apparaat alleen versleuteld:
 *     wachtwoord   AES-256-GCM met PBKDF2-SHA256(wachtwoord, zout, rondes)
 *     herstel      AES-256-GCM met HKDF(herstelcode van 160 willekeurige bits)
 *     fysiek       AES-256-GCM met HKDF(32 bytes die een fysieke sleutel of passkey uitrekent, WebAuthn PRF); per sleutel één
 *     alleen       true = het wachtwoordslot is vervangen door iets wat niemand kent; open gaat met een fysieke sleutel of herstelcode
 *   kop            naam, soort, tekst van een notitie: AES-256-GCM met HKDF(hoofdsleutel, "koppen"). De kluis, het item en de
 *                  versie tellen mee in de controle: de server kan geen koppen verwisselen of een oude als nieuw laten doorgaan.
 *   inhoud         per bestand een eigen willekeurige sleutel (die staat in de kop), in delen van 2 MB. Het nummer van het deel
 *                  en "dit is het laatste" zitten in de nonce: delen wisselen, weglaten of afkappen valt op.
 *   bewijs         HKDF(hoofdsleutel, "bewijs"): hiermee laat het apparaat zien dat de kluis open is als de sleutels wijzigen.
 */
const V = 1, enc = new TextEncoder(), dec = new TextDecoder("utf-8", { fatal: true });
export const DEEL = 2 * 1024 ** 2, RONDES = 1_000_000, MIN_RONDES = 600_000, MAX_RONDES = 10_000_000;
const random = (n) => crypto.getRandomValues(new Uint8Array(n));

export function b64(bytes) {
  let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function van64(text) {
  const s = atob(text.replace(/-/g, "+").replace(/_/g, "/")), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

const aes = (raw) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
async function hkdf(raw, zout, doel) {
  const k = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: enc.encode(zout), info: enc.encode(`eigen-kluis-${V} ${doel}`) }, k, 256));
}
async function dicht(key, data, bij) {
  const iv = random(12), ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: enc.encode(bij) }, key, data));
  const out = new Uint8Array(12 + ct.length); out.set(iv); out.set(ct, 12);
  return b64(out);
}
async function open(key, text, bij) {
  const all = van64(text);
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: all.subarray(0, 12), additionalData: enc.encode(bij) }, key, all.subarray(12)));
}

async function wachtwoordSleutel(wachtwoord, zout, rondes) {
  // Een server die minder rondes opgeeft, zou raden makkelijker maken: dan doen we niets met het wachtwoord.
  if (!(rondes >= MIN_RONDES && rondes <= MAX_RONDES)) throw new Error("De gegevens van deze kluis kloppen niet");
  const k = await crypto.subtle.importKey("raw", enc.encode(wachtwoord.normalize("NFC").trim()), "PBKDF2", false, ["deriveBits"]);
  return aes(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: van64(zout), iterations: rondes }, k, 256));
}

// ───────── Wachtwoord en herstelcode ─────────

// Zonder tekens die op elkaar lijken (0/O, 1/l/I); bij de herstelcode maakt groot of klein niet uit.
const LETTERS = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789", CODE = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
/** Vier blokjes van vijf willekeurige tekens: met geen computer te raden. */
export function maakWachtwoord() {
  let s = "";
  while (s.length < 20) for (const x of random(32)) if (x < 256 - (256 % LETTERS.length) && s.length < 20) s += LETTERS[x % LETTERS.length];
  return s.match(/.{5}/g).join("-");
}
/** null als het sterk genoeg is, anders wat er mis is. De back-up kan in verkeerde handen komen, dus kort mag hier niet. */
export function teZwak(wachtwoord) {
  const w = wachtwoord.trim();
  if (w.length < 14) return "Kies minstens 14 tekens. Een korte zin mag ook.";
  if (new Set(w.toLowerCase()).size < 7 || /^\d+$/.test(w)) return "Dit is te makkelijk te raden. Gebruik meer verschillende tekens.";
  return null;
}
const maakCode = () => [...random(32)].map((x) => CODE[x & 31]).join("").match(/.{4}/g).join("-");
/** Wat iemand overtypt, met of zonder streepjes, en een O voor een 0. */
const leesCode = (code) => {
  const s = code.toUpperCase().replace(/[^0-9A-Z]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  if (s.length !== 32) throw new Error("Een herstelcode heeft 32 tekens");
  return enc.encode(s);
};
const herstelSleutel = async (code, id) => aes(await hkdf(leesCode(code), id, "herstel"));

// ───────── De kluis maken, openen en het slot vervangen ─────────

async function opSlot(id, hoofd, wachtwoord, herstel, fysiek) {
  const zout = b64(random(16));
  return { v: V, rondes: RONDES, zout, wachtwoord: await dicht(await wachtwoordSleutel(wachtwoord, zout, RONDES), hoofd, `${id} wachtwoord`), herstel, ...(fysiek?.length ? { fysiek } : {}) };
}
const metCode = async (id, hoofd, code) => dicht(await herstelSleutel(code, id), hoofd, `${id} herstel`);
const bewijsVan = async (id, hoofd) => b64(await hkdf(hoofd, id, "bewijs"));

/** Een nieuwe kluis. `verzoek` gaat naar de server; de herstelcode ziet alleen de gebruiker, en nu alleen. */
export async function maakKluis(wachtwoord) {
  const id = crypto.randomUUID(), hoofd = random(32), code = maakCode();
  return { verzoek: { id, sleutels: await opSlot(id, hoofd, wachtwoord, await metCode(id, hoofd, code)), bewijs: await bewijsVan(id, hoofd) }, code, hoofd };
}

/** De hoofdsleutel uit { id, sleutels } met { wachtwoord } of { code }. */
export async function hoofdsleutel({ id, sleutels }, { wachtwoord, code }) {
  if (sleutels.v !== V) throw new Error("Deze kluis is met een nieuwere versie gemaakt. Werk eerst bij.");
  const key = code === undefined ? await wachtwoordSleutel(wachtwoord, sleutels.zout, sleutels.rondes) : await herstelSleutel(code, id);
  try { return await open(key, code === undefined ? sleutels.wachtwoord : sleutels.herstel, `${id} ${code === undefined ? "wachtwoord" : "herstel"}`); }
  catch { throw new Error(code === undefined ? "Dit wachtwoord klopt niet" : "Deze herstelcode klopt niet"); }
}

/** Een ander wachtwoord. De inhoud hoeft niet opnieuw versleuteld te worden: alleen het slot verandert. */
export async function nieuwWachtwoord({ id, sleutels, versie }, hoofd, wachtwoord) {
  return { sleutels: await opSlot(id, hoofd, wachtwoord, sleutels.herstel, sleutels.fysiek), bewijs: await bewijsVan(id, hoofd), versie: versie + 1 };
}
/** Een nieuwe herstelcode; de oude werkt daarna niet meer. */
export async function nieuweCode({ id, sleutels, versie }, hoofd) {
  const code = maakCode();
  return { code, verzoek: { sleutels: { ...sleutels, herstel: await metCode(id, hoofd, code) }, bewijs: await bewijsVan(id, hoofd), versie: versie + 1 } };
}

/** Wat een fysieke sleutel voor deze kluis moet uitrekenen: voor elke kluis iets anders. */
export const fysiekeVraag = async (id) => new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(`eigen-kluis-${V} ${id}`)));
const fysiekeSleutel = async (id, uitkomst) => { if (uitkomst.length !== 32) throw new Error("Deze sleutel gaf geen goed antwoord"); return aes(await hkdf(uitkomst, id, "fysiek")); };
export async function metFysiek({ id, sleutels }, nummer, uitkomst) {
  const f = sleutels.fysiek?.find((x) => x.id === nummer);
  try { return await open(await fysiekeSleutel(id, uitkomst), f.dicht, `${id} fysiek ${nummer}`); } catch { throw new Error("Deze sleutel hoort niet bij je kluis"); }
}
/** Een sleutel erbij. De inhoud verandert niet. */
export async function fysiekErbij({ id, sleutels, versie }, hoofd, nummer, uitkomst) {
  const nieuw = { id: nummer, sinds: Date.now(), dicht: await dicht(await fysiekeSleutel(id, uitkomst), hoofd, `${id} fysiek ${nummer}`) };
  return { sleutels: { ...sleutels, fysiek: [...(sleutels.fysiek ?? []), nieuw] }, bewijs: await bewijsVan(id, hoofd), versie: versie + 1 };
}
/** Een sleutel weg. De laatste kan alleen weg zolang het wachtwoord nog werkt. */
export async function fysiekWeg({ id, sleutels, versie }, hoofd, nummer) {
  const { fysiek = [], ...rest } = sleutels, over = fysiek.filter((f) => f.id !== nummer);
  if (!over.length && sleutels.alleen) throw new Error("Zet eerst je wachtwoord weer aan");
  return { sleutels: { ...rest, ...(over.length ? { fysiek: over } : {}) }, bewijs: await bewijsVan(id, hoofd), versie: versie + 1 };
}
/** Het wachtwoord uitzetten: het slot krijgt een wachtwoord dat nergens bewaard blijft. Een nieuw wachtwoord zet het weer aan. */
export async function alleenFysiek({ id, sleutels, versie }, hoofd) {
  if (!sleutels.fysiek?.length) throw new Error("Voeg eerst een sleutel toe");
  return { sleutels: { ...(await opSlot(id, hoofd, b64(random(32)), sleutels.herstel, sleutels.fysiek)), alleen: true }, bewijs: await bewijsVan(id, hoofd), versie: versie + 1 };
}

/** Een open kluis: koppen lezen en schrijven. De sleutel erin is niet uit de browser te halen. */
export async function openKluis(id, hoofd) {
  const key = await aes(await hkdf(hoofd, id, "koppen")), bij = (item, versie) => `${id} ${item} ${versie}`;
  return {
    /** Aangevuld tot een veelvoud van 256 bytes: de lengte verraadt dan niet hoe lang een naam is. */
    async kop(item, versie, inhoud) {
      const data = enc.encode(JSON.stringify(inhoud)), vol = new Uint8Array(Math.ceil(data.length / 256) * 256).fill(32); vol.set(data);
      return dicht(key, vol, bij(item, versie));
    },
    async lees(item, versie, kop) { return JSON.parse(dec.decode(await open(key, kop, bij(item, versie)))); },
  };
}

// ───────── De inhoud van een bestand ─────────

const nonce = (n, laatste) => { const iv = new Uint8Array(12), v = new DataView(iv.buffer); v.setUint32(4, n); v.setUint32(8, laatste ? 1 : 0); return iv; };
export const aantalDelen = (grootte) => Math.max(1, Math.ceil(grootte / DEEL));
/** Een nieuwe bestandssleutel. Gebruik hem voor één bestand en één keer uploaden: de nonces tellen gewoon door. */
export const bestandSleutel = () => b64(random(32));
/** Deel n versleutelen of openen. `item` telt mee in de controle. */
export async function inhoud(sleutel, item, delen) {
  const key = await aes(van64(sleutel)), hoe = (n) => ({ name: "AES-GCM", iv: nonce(n, n === delen - 1), additionalData: enc.encode(item) });
  return {
    dicht: async (n, data) => new Uint8Array(await crypto.subtle.encrypt(hoe(n), key, data)),
    open: async (n, data) => new Uint8Array(await crypto.subtle.decrypt(hoe(n), key, data)),
  };
}
