/**
 * Een geheim met een link: alles versleutelen en openen. Dit draait alleen op het toestel van wie het verstuurt (de app en de Kluis), op de pagina van wie de
 * link krijgt (web/geheim.js), en in de tests. Zonder afhankelijkheden: alleen WebCrypto.
 *
 *   link       <je cloud>/d/geheim/<nummer>#<sleutel>. De sleutel is 32 willekeurige bytes. Een browser stuurt wat achter het hekje staat nooit mee.
 *   hoofd      de sleutel. Zit er een wachtwoord op, dan daarachter PBKDF2-SHA256(wachtwoord, zout uit de sleutel, 600.000 rondes): je hebt dan allebei nodig,
 *              en wie alleen de link heeft moet voor elke gok bij je cloud langs, die na een paar keer stopt.
 *   kop        de tekst, of naam en grootte van het bestand: AES-256-GCM met HKDF(hoofd, "kop").
 *   inhoud     een bestand in delen van 2 MB: AES-256-GCM met HKDF(hoofd, "inhoud"). Het nummer van het deel en "dit is het laatste" zitten in de nonce:
 *              delen wisselen, weglaten of afkappen valt op. Elke sleutel is voor één geheim.
 *   bewijs     HKDF(hoofd, "bewijs"). De cloud kent daar alleen de hash van, en geeft pas iets (en telt pas een keer) als dit klopt.
 */
const enc = new TextEncoder(), dec = new TextDecoder("utf-8", { fatal: true }), RONDES = 600_000;
export const DEEL = 2 * 1024 ** 2, MAX_BESTAND = 250 * DEEL, MAX_TEKST = 140_000;
const random = (n) => crypto.getRandomValues(new Uint8Array(n)), pauze = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (bytes) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const van64 = (t) => Uint8Array.from(atob(t.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));

const aes = (raw) => crypto.subtle.importKey("raw", raw, "AES-GCM", false, ["encrypt", "decrypt"]);
async function hkdf(raw, doel) {
  const k = await crypto.subtle.importKey("raw", raw, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: enc.encode(`eigen-geheim-1 ${doel}`) }, k, 256));
}
/** Wat er uit de sleutel in de link en het wachtwoord komt. */
export async function sleutels(sleutel, wachtwoord = "") {
  let hoofd = sleutel; const ww = wachtwoord.normalize("NFC").trim();
  if (ww) {
    const k = await crypto.subtle.importKey("raw", enc.encode(ww), "PBKDF2", false, ["deriveBits"]);
    const rek = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: await hkdf(sleutel, "zout"), iterations: RONDES }, k, 256);
    hoofd = new Uint8Array(64); hoofd.set(sleutel); hoofd.set(new Uint8Array(rek), 32);
  }
  return { kop: await aes(await hkdf(hoofd, "kop")), inhoud: await aes(await hkdf(hoofd, "inhoud")), bewijs: b64(await hkdf(hoofd, "bewijs")) };
}
/** De sleutel uit het stuk achter het hekje, of null als de link niet compleet is. */
export const uitLink = (hekje) => { const s = hekje.replace(/^#/, ""); return /^[\w-]{43}$/.test(s) ? van64(s) : null; };

/** Aangevuld tot een veelvoud van 256 bytes: de lengte verraadt dan niet hoe lang een wachtwoord is. */
async function dichteKop(key, wat) {
  const data = enc.encode(JSON.stringify(wat)), vol = new Uint8Array(Math.ceil(data.length / 256) * 256).fill(32), iv = random(12); vol.set(data);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, vol)), uit = new Uint8Array(12 + ct.length); uit.set(iv); uit.set(ct, 12); return b64(uit);
}
export async function openKop(key, kop) { const alles = van64(kop); return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: alles.subarray(0, 12) }, key, alles.subarray(12)))); }
const nonce = (n, laatste) => { const iv = new Uint8Array(12), v = new DataView(iv.buffer); v.setUint32(4, n); v.setUint32(8, laatste ? 1 : 0); return { name: "AES-GCM", iv }; };
export const openDeel = async (key, n, delen, data) => new Uint8Array(await crypto.subtle.decrypt(nonce(n, n === delen - 1), key, data));

/** Een File of Blob om te versturen. */
export const vanBestand = (f, naam = f.name) => ({ naam, grootte: f.size, lees: async (van, tot) => new Uint8Array(await f.slice(van, tot).arrayBuffer()) });

/**
 * Een geheim klaarzetten. `stuur(method, pad, body)` doet een verzoek aan je cloud: `body` is een object of bytes. `tekst`, of `bestand` uit vanBestand.
 * `label` is hoe het in je eigen lijst heet; dat kan je cloud wel lezen. Geeft { id, link, tot }: de link is hierna nergens anders meer te vinden.
 */
export async function maakGeheim({ tekst, verberg = false, bestand, label, wachtwoord = "", uren, keer, toon }, { stuur, voortgang = () => {}, gestopt = () => false }) {
  if (!globalThis.crypto?.subtle) throw new Error("Dit kan alleen over een veilige verbinding (https).");
  if (bestand ? bestand.grootte > MAX_BESTAND : enc.encode(tekst).length > MAX_TEKST) throw new Error(bestand ? "Dit bestand is groter dan 500 MB. Deel het vanuit Bestanden met een gewone link." : "Deze tekst is te lang. Verstuur hem als bestand.");
  const id = crypto.randomUUID(), token = b64(random(16)), sleutel = random(32), k = await sleutels(sleutel, wachtwoord), delen = bestand ? Math.max(1, Math.ceil(bestand.grootte / DEEL)) : 0;
  const r = await stuur("POST", "/api/kluis/geheimlinks", {
    id, token, soort: bestand ? "bestand" : "tekst", naam: label, kop: await dichteKop(k.kop, bestand ? { naam: bestand.naam, grootte: bestand.grootte } : { tekst, verberg }),
    bewijs: k.bewijs, slot: !!wachtwoord.trim(), toon, delen, uren, keer,
  });
  try {
    for (let n = 0; n < delen; n++) {
      if (gestopt()) throw new Error("Gestopt. Er is niets verstuurd.");
      voortgang(n / delen);
      const data = await bestand.lees(n * DEEL, (n + 1) * DEEL);
      await stuur("PUT", `/api/kluis/geheimlinks/${id}/delen/${n}`, new Uint8Array(await crypto.subtle.encrypt(nonce(n, n === delen - 1), k.inhoud, data)));
    }
  } catch (e) { stuur("DELETE", `/api/kluis/geheimlinks/${id}`).catch(() => { /* anders ruimt de cloud het zelf op */ }); throw e; }
  return { id, link: `${r.adres}${token}#${b64(sleutel)}`, tot: r.tot };
}

/** Voor de app: hetzelfde verzoek een paar keer proberen. Elk verzoek hiervan mag vaker aankomen. */
export async function naarCloud(method, pad, body) {
  const bytes = body instanceof Uint8Array;
  for (let keer = 1; ; keer++) {
    const r = await fetch(pad, { method, cache: "no-store", ...(body === undefined ? {} : { headers: { "Content-Type": bytes ? "application/octet-stream" : "application/json" }, body: bytes ? body : JSON.stringify(body) }) }).catch(() => null);
    if (r?.ok) return r.json(); const fout = await r?.json().catch(() => null);
    if ((!r || r.status >= 502 || (r.status === 429 && bytes)) && keer < 5) { await pauze(700 * keer); continue; }
    throw Object.assign(new Error(fout?.error ?? (r ? "Dat lukte niet. Probeer het zo opnieuw." : "Geen verbinding met je cloud.")), { status: r?.status ?? 0 });
  }
}
