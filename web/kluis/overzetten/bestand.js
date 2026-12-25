/**
 * Het verhuisbestand van René Tools: stamgegevens, foto's van documenten en de handtekening, op slot met een code. Alleen WebCrypto, dus
 * ook te testen in Node. De vorm (alles big-endian):
 *   "ECVERHUIS1" · ronden (4) · zout (16) · iv (12) · AES-256-GCM(inhoud), met alles ervoor als extra gecontroleerde gegevens
 *   sleutel = PBKDF2-HMAC-SHA256(code zonder spaties en streepjes, in hoofdletters, zout, ronden)
 *   inhoud = lengte van de json (4) · json (utf-8) · de foto's achter elkaar, in de volgorde van json.fotos
 *   json = { app, versie: 1, gemaakt, records: [{ id, type, label, fields }], fotos: [{ document, kant: "front"|"back", type, lengte, sha256 }],
 *            handtekening?: data-adres (png), verhouding?, aantallen: { persoon: 3, …, foto: 4 } }
 */
const KOP = new TextEncoder().encode("ECVERHUIS1"), VOOR = KOP.length + 4 + 16 + 12, MAX = 100 * 1024 ** 2;
const fout = (t) => new Error(t);
const sleutel = async (code, zout, iterations, doel) => crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt: zout, iterations }, await crypto.subtle.importKey("raw", new TextEncoder().encode(code.replace(/[\s-]/g, "").toUpperCase()), "PBKDF2", false, ["deriveKey"]), { name: "AES-GCM", length: 256 }, false, [doel]);
export const hex = async (bytes) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");

export async function openVerhuis(bytes, code) {
  if (bytes.length < VOOR + 16 || KOP.some((b, i) => bytes[i] !== b)) throw fout("Dit is geen verhuisbestand van René Tools"); if (bytes.length > MAX) throw fout("Dit bestand is te groot");
  const ronden = new DataView(bytes.buffer, bytes.byteOffset).getUint32(KOP.length); if (ronden < 200_000 || ronden > 5_000_000) throw fout("Dit is geen verhuisbestand van René Tools");
  let open; try { open = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(VOOR - 12, VOOR), additionalData: bytes.subarray(0, VOOR) }, await sleutel(code, bytes.subarray(KOP.length + 4, VOOR - 12), ronden, "decrypt"), bytes.subarray(VOOR))); } catch { throw fout("De code klopt niet, of het bestand is beschadigd"); }
  const n = new DataView(open.buffer).getUint32(0); let j; try { j = JSON.parse(new TextDecoder().decode(open.subarray(4, 4 + n))); } catch { throw fout("Dit bestand is beschadigd"); }
  if (j.versie !== 1) throw fout("Dit bestand komt uit een nieuwere versie van René Tools. Werk eerst Eigen Cloud bij.");
  if (!Array.isArray(j.records) || !Array.isArray(j.fotos)) throw fout("Dit bestand is beschadigd"); let plek = 4 + n;
  for (const f of j.fotos) { f.data = open.subarray(plek, plek += f.lengte); if (f.data.length !== f.lengte || (await hex(f.data)) !== f.sha256) throw fout("Een foto in dit bestand is beschadigd"); }
  if (plek !== open.length) throw fout("Dit bestand is beschadigd"); return j;
}
/** Zo maakt Tools het. Hier alleen voor de tests en als voorbeeld. */
export async function maakVerhuis(inhoud, fotos, code, ronden = 600_000) {
  const json = new TextEncoder().encode(JSON.stringify({ ...inhoud, fotos: await Promise.all(fotos.map(async ({ data, ...f }) => ({ ...f, lengte: data.length, sha256: await hex(data) }))) })), open = new Uint8Array(4 + json.length + fotos.reduce((t, f) => t + f.data.length, 0));
  new DataView(open.buffer).setUint32(0, json.length); open.set(json, 4); let p = 4 + json.length; for (const f of fotos) { open.set(f.data, p); p += f.data.length; }
  const voor = new Uint8Array(VOOR); voor.set(KOP); new DataView(voor.buffer).setUint32(KOP.length, ronden); crypto.getRandomValues(voor.subarray(KOP.length + 4));
  const dicht = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: voor.subarray(VOOR - 12), additionalData: voor }, await sleutel(code, voor.subarray(KOP.length + 4, VOOR - 12), ronden, "encrypt"), open)), uit = new Uint8Array(VOOR + dicht.length); uit.set(voor); uit.set(dicht, VOOR); return uit;
}
