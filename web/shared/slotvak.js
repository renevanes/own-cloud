/**
 * Een vak op dit toestel waarin alles op slot zit: een verzameling van de browser (Cache) waarvan ook de adressen en de kopregels versleuteld zijn.
 * De pagina's gebruiken dit bestand gewoon; de service worker krijgt het van de server erbij geplakt (src/webschil.ts), zonder het woord export.
 *
 * Uit één geheim per vak (32 bytes, van web/sw-slot.js) komen twee sleutels: één die van een adres een onleesbare plek maakt (HMAC-SHA-256) en
 * één voor de inhoud (AES-256-GCM). Op zo'n plek staat een antwoord met één kopregel, X-Slot: het echte adres, de status, de kopregels en een
 * nummer voor deze beurt, op slot. De inhoud staat erachter in stukken van 1 MB, elk met 12 bytes begingetal ervoor en 16 bytes controle erachter.
 * Bij elk stuk hoort de beurt, het volgnummer en of het het laatste is: verwisselen, weglaten of afbreken valt dus op. Door de stukken hoeft een
 * grote film niet in zijn geheel open om een stukje te laten zien.
 */
export const STUK = 1024 ** 2;
const EROMHEEN = 28, OP_SLOT = "/op-slot/", tekst = new TextEncoder(), leesbaar = new TextDecoder();
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const b64 = (b) => { let s = ""; for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192)); return btoa(s); };
const unb64 = (s) => Uint8Array.from(atob(s), (x) => x.charCodeAt(0));

export async function sleutelsUit(geheim, naam) {
  const basis = await crypto.subtle.importKey("raw", geheim, "HKDF", false, ["deriveKey"]);
  const maak = (wat, soort, doel) => crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: tekst.encode(`eigen-offline ${wat} ${naam}`) }, basis, soort, false, doel);
  const [inhoud, plek] = await Promise.all([maak("inhoud", { name: "AES-GCM", length: 256 }, ["encrypt", "decrypt"]), maak("plek", { name: "HMAC", hash: "SHA-256", length: 256 }, ["sign"])]);
  return { inhoud, plek };
}
export async function dicht(sleutel, bytes, hoort) {
  const iv = crypto.getRandomValues(new Uint8Array(12)), ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: tekst.encode(hoort) }, sleutel, bytes));
  const uit = new Uint8Array(12 + ct.length); uit.set(iv); uit.set(ct, 12); return uit;
}
export const ontsluit = async (sleutel, bytes, hoort) => new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: tekst.encode(hoort) }, sleutel, bytes.subarray(12)));
const bij = (beurt, i, laatste) => `${beurt} ${i}${laatste ? " einde" : ""}`;

/** Een stroom op slot, in stukken. Pas als het volgende stuk er is weten we dat het vorige niet het laatste was. */
export function dichtStroom(sleutel, beurt) {
  let rest = new Uint8Array(STUK), vol = 0, i = 0;
  return new TransformStream({
    async transform(deel, uit) {
      for (let van = 0; van < deel.length;) {
        if (vol === STUK) { uit.enqueue(await dicht(sleutel, rest, bij(beurt, i++, false))); vol = 0; }
        const n = Math.min(STUK - vol, deel.length - van); rest.set(deel.subarray(van, van + n), vol); vol += n; van += n;
      }
    },
    async flush(uit) { uit.enqueue(await dicht(sleutel, rest.subarray(0, vol), bij(beurt, i, true))); rest = null; },
  });
}
/** Hoe groot is wat hierin zit? */
export const grootteVan = (blob) => blob.size - Math.ceil(blob.size / (STUK + EROMHEEN)) * EROMHEEN;
/** Byte `van` tot en met `tot` van iets wat op slot staat, als stroom. Alleen de stukken die nodig zijn gaan open. */
export function openStroom(sleutel, beurt, blob, van = 0, tot = grootteVan(blob) - 1) {
  const dik = STUK + EROMHEEN, aantal = Math.ceil(blob.size / dik); let i = Math.floor(van / STUK);
  return new ReadableStream({
    async pull(uit) {
      const klaar = await ontsluit(sleutel, new Uint8Array(await blob.slice(i * dik, (i + 1) * dik).arrayBuffer()), bij(beurt, i, i === aantal - 1));
      const deel = klaar.subarray(Math.max(0, van - i * STUK), tot + 1 - i * STUK); if (deel.length) uit.enqueue(deel);
      if (++i >= aantal || i * STUK > tot) uit.close(); else if (!deel.length) return this.pull(uit);
    },
  }, { highWaterMark: 0 });
}

/** Het vak `naam`, met dezelfde handelingen als een Cache. Wat er nog zonder slot in staat (van voor deze versie) blijft leesbaar tot het is omgezet. */
export async function openVak(naam, geheim) {
  const cache = await caches.open(naam), { inhoud, plek } = geheim ? await sleutelsUit(geheim, naam) : {}; let lijst;
  const adres = (x) => { const u = new URL(typeof x === "string" ? x : x.url, self.location.origin); u.hash = ""; return u.href; };
  const plekVan = async (url) => new URL(OP_SLOT + hex(new Uint8Array(await crypto.subtle.sign("HMAC", plek, tekst.encode(url)))), self.location.origin).href;
  /** De kopregel open. Lukt dat niet (beschadigd, of van een oude sleutel), dan is het er voor ons niet. */
  const kopVan = async (r) => { try { return JSON.parse(leesbaar.decode(await ontsluit(inhoud, unb64(r.headers.get("X-Slot")), "kop"))); } catch { return null; } };
  const isDicht = (url) => new URL(url).pathname.startsWith(OP_SLOT);
  async function zoek(x) {
    const url = adres(x), r = inhoud && await cache.match(await plekVan(url)); if (r) { const kop = await kopVan(r); if (kop?.url === url) return { r, kop }; }
    const oud = await cache.match(url, { ignoreVary: true }); return oud && { oud };
  }
  /** Eén tegelijk per adres, ook als een pagina en de service worker hetzelfde willen: anders zet omzetten iets ouds over iets nieuws heen. */
  const alleen = (url, doe) => (navigator.locks ? navigator.locks.request(`eigen-slot ${naam} ${url}`, doe) : doe());
  async function zet(url, r) {
    const beurt = crypto.randomUUID(), kop = { url, beurt, status: r.status, headers: [...r.headers] };
    const slot = b64(await dicht(inhoud, tekst.encode(JSON.stringify(kop)), "kop"));
    await cache.put(await plekVan(url), new Response((r.body ?? new Blob([]).stream()).pipeThrough(dichtStroom(inhoud, beurt)), { headers: { "X-Slot": slot } }));
    await cache.delete(url, { ignoreVary: true });
  }
  let gelezen, klaar = false;
  async function lees() {
    const begin = (lijst = new Map()), los = (await cache.keys()).filter((k) => !isDicht(k.url)); // wat er tijdens het lezen bij komt of weggaat, staat meteen in begin (weg = null)
    const oud = await Promise.all(los.map(async (k) => [adres(k), (await cache.match(k, { ignoreVary: true }))?.headers]));
    const slot = !inhoud ? [] : await Promise.all((await cache.matchAll()).filter((r) => r.headers.has("X-Slot")).map(async (r) => { const kop = await kopVan(r); return kop && [kop.url, new Headers(kop.headers)]; }));
    const samen = new Map([...oud, ...slot.filter(Boolean)]); for (const [url, h] of begin) { samen.delete(url); samen.set(url, h); }
    lijst = new Map([...samen].filter(([, h]) => h)); klaar = true;
  }
  const vak = {
    naam,
    async match(x) {
      const h = await zoek(x); if (!h || h.oud) return h?.oud; const blob = await h.r.blob(), n = grootteVan(blob);
      try { const eerste = n <= STUK && await ontsluit(inhoud, new Uint8Array(await blob.arrayBuffer()), bij(h.kop.beurt, 0, true)); return new Response([204, 205, 304].includes(h.kop.status) ? null : eerste || openStroom(inhoud, h.kop.beurt, blob), { status: h.kop.status, headers: h.kop.headers }); }
      catch { await vak.delete(x); return undefined; }
    },
    /** Een deel van een groot bestand, bijvoorbeeld van een film: { grootte, headers, stroom(van, tot) }. */
    async deel(x) {
      const h = await zoek(x); if (!h) return null; const blob = await (h.r ?? h.oud).blob();
      return h.oud ? { grootte: blob.size, headers: h.oud.headers, stroom: (van, tot) => blob.slice(van, tot + 1).stream() } : { grootte: grootteVan(blob), headers: new Headers(h.kop.headers), stroom: (van, tot) => openStroom(inhoud, h.kop.beurt, blob, van, tot) };
    },
    async put(x, r) {
      const url = adres(x), headers = new Headers(r.headers); await (inhoud ? alleen(url, () => zet(url, r)) : cache.put(url, r));
      lijst?.delete(url); lijst?.set(url, headers);
    },
    async delete(x) { const url = adres(x), weg = !!inhoud && await cache.delete(await plekVan(url)), oud = await cache.delete(url, { ignoreVary: true }); lijst?.delete(url); if (lijst && !klaar) lijst.set(url, null); return weg || oud; },
    /** Wat er is, het oudste eerst: { url, headers }. Eén keer lezen, daarna houdt dit vak het zelf bij. Alleen voor wie als enige in dit vak schrijft. */
    async keys() { await (gelezen ??= lees()); return [...lijst].map(([url, headers]) => ({ url, headers })); },
    /** Wat er nog zonder slot staat, alsnog op slot. Afgebroken halverwege is niet erg: de volgende keer gaat het verder. */
    async omzetten() {
      if (inhoud) for (const k of await cache.keys()) if (!isDicht(k.url)) await alleen(k.url, async () => { const r = await cache.match(k, { ignoreVary: true }); if (r) await zet(k.url, r); });
    },
  };
  return vak;
}
