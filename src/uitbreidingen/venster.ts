// taal: niet vertalen (code die in het venster van een uitbreiding draait)
/**
 * Het afgesloten venster. Een uitbreiding draait in een iframe met een eigen, lege herkomst: ze kan niet bij het scherm eromheen, niet bij
 * cookies of opslag, en heeft geen netwerk. Alles gaat via berichten aan het scherm eromheen (web/features/uitbreidingen.js), dat elk verzoek
 * met alleen de toegestane rechten aan de server geeft. Dit stukje staat vóór de uitbreiding en maakt daar `cloud` van.
 */
const BRUG = `(() => {
  const wacht = new Map(), ouder = window.parent; let nr = 0, info;
  const vraag = (wat, data) => new Promise((ok, nee) => { const id = ++nr; wacht.set(id, [ok, nee]); ouder.postMessage({ cloud: 1, id, wat, data }, "*"); });
  addEventListener("message", (e) => {
    if (e.source !== ouder || !e.data || e.data.cloud !== 1) return;
    const { id, uit, fout, kleuren } = e.data;
    if (kleuren) { for (const [k, v] of Object.entries(kleuren)) document.documentElement.style.setProperty("--cloud-" + k, v); document.documentElement.style.colorScheme = kleuren.scheme; return; }
    const w = wacht.get(id); if (!w) return; wacht.delete(id);
    if (fout) w[1](Object.assign(new Error(fout.message), { status: fout.status })); else w[0](uit);
  });
  const antwoord = (r) => ({ status: r.status, ok: r.status >= 200 && r.status < 300, headers: r.headers, blob: () => new Blob([r.data], { type: r.headers["content-type"] || "" }), arrayBuffer: () => r.data, text: () => new TextDecoder().decode(r.data), json: () => JSON.parse(new TextDecoder().decode(r.data)) });
  window.cloud = Object.freeze({
    /** cloud.api("/tasks"), cloud.api("/tasks", { method: "POST", body: { title: "Melk" } }). Bestanden komen als Blob. */
    api: (path, o = {}) => vraag("api", { path: String(path), method: o.method || "GET", body: o.body }),
    /** Naar een adres uit "hosts" in het manifest. {{secret:id}} in een kop of de inhoud vult de cloud zelf in. */
    fetch: async (url, o = {}) => antwoord(await vraag("fetch", { url: String(url), method: o.method || "GET", headers: o.headers || {}, body: o.body })),
    storage: Object.freeze({ get: (key) => vraag("get", { key }), set: (key, value) => vraag("set", { key, value }), remove: (key) => vraag("set", { key, value: null }), keys: () => vraag("keys", {}) }),
    info: () => (info ??= vraag("info", {})),
    close: () => vraag("close", {}),
  });
  vraag("klaar", {});
  for (const n of ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel", "WebTransport"]) try { delete window[n]; Object.defineProperty(window, n, { value: undefined }); } catch {}
})();`;
const STIJL = `:root{--cloud-background:#fff;--cloud-text:#111;--cloud-muted:#666;--cloud-line:#ddd;--cloud-accent:#0a6b4b;--cloud-accent-text:#fff;--cloud-card:#fff}body{margin:0;padding:16px;font:16px/1.5 system-ui,sans-serif;background:var(--cloud-background);color:var(--cloud-text)}button,input,select,textarea{font:inherit;color:inherit}`;

/** Niets van buiten, geen netwerk, geen formulieren naar elders. Ook als iemand dit adres los opent blijft het een afgesloten bladzijde. */
export const CSP = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'self'; webrtc 'block'; sandbox allow-scripts allow-forms";
/**
 * Gaat een bladzijde naar een ander adres, dan zoekt Chromium daar alvast contact mee vóór de regels hierboven nee zeggen. In de naam van dat
 * adres past informatie. Met deze kop blijft ook dat contact dicht (gemeten met Chrome 159); een browser die hem niet kent, slaat hem over.
 */
export const GEEN_VERBINDING = "()";
export const pagina = (html: string) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${STIJL}</style><script>${BRUG}</script>${html.replace(/^\s*<!doctype[^>]*>/i, "")}`;
