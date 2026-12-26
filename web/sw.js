/* Offline data is explicit, account-scoped, bounded, and cleared on sign-out or session invalidation. */
// Welke bestanden de app zonder verbinding nodig heeft (SHELL) en de naam van die verzameling (PUBLIC) zet de server
// hierboven, uit de bestanden zelf (src/webschil.ts). Niet met de hand bijhouden.
const { naam: PUBLIC, bestanden: SHELL, uitbreidingen: UITBREIDINGEN } = self.EIGEN_SCHIL;
const PRIVATE = "eigen-private-", MAX_ENTRIES = 300, MAX_BYTES = 100 * 1024 ** 2, MAX_AGE = 24 * 3600_000;
// Bestanden die je zelf offline bewaart: leesbaar tot 30 dagen na het laatste contact met je cloud (dat is de leeftijd van /api/me).
const KEEP_BYTES = 1024 ** 3, KEEP_AGE = 30 * 24 * 3600_000, PDF = ["/pdf/aanvulling.js", "/pdf/worker.js", "/pdf/pdf.min.mjs", "/pdf/pdf.worker.min.mjs"];
let syncing, cacheWork = Promise.resolve();
const database = new Promise((resolve, reject) => {
  const open = indexedDB.open("eigen-offline-v1", 1);
  open.onupgradeneeded = () => { open.result.createObjectStore("meta"); open.result.createObjectStore("queue", { keyPath: "id" }); };
  open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error);
});
async function table(store, method, value, key) {
  const db = await database, tx = db.transaction(store, ["get", "getAll"].includes(method) ? "readonly" : "readwrite");
  const request = tx.objectStore(store)[method](...(value === undefined ? [] : key === undefined ? [value] : [value, key]));
  return new Promise((resolve, reject) => { tx.oncomplete = () => resolve(request.result); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
}
const config = () => table("meta", "get", "config");
const identity = (user) => `${user.cloudInstance ?? "legacy"}:${user.id}:${user.sessionGeneration ?? 0}`;
async function clear() {
  await table("meta", "put", null, "config"); await table("meta", "put", [], "files"); await table("queue", "clear"); await cacheWork.catch(() => {});
  for (const name of await caches.keys()) if (name.startsWith(PRIVATE)) await caches.delete(name);
}
const keepName = (c) => `${PRIVATE}${c.identity}:bestanden`, keepKey = (id) => `/api/bestanden/${id}/inhoud`;
/** Uitbreidingen: alleen bewaren wat voor deze gebruiker aan staat (web/features/uitbreidingen.js). Een nieuwe versie haalt ze opnieuw op. */
const bewaarUitbreidingen = async (ids) => {
  const c = await caches.open(PUBLIC), hebben = new Set((await c.keys()).map((r) => new URL(r.url).pathname)), nodig = ids.flatMap((id) => UITBREIDINGEN[id] ?? []);
  await c.addAll(nodig.filter((f) => !hebben.has(f)));
  // Een pdf-onderdeel tekent en schrijft met wat er al in /pdf/ staat.
  if (ids.includes("pdf")) await c.addAll([...PDF, "/pdf/pdf-lib.min.mjs"].filter((f) => !hebben.has(f)));
  for (const f of hebben) if (f.startsWith("/uitbreidingen/") && !nodig.includes(f)) await c.delete(f);
};
const kept = async () => (await table("meta", "get", "files")) ?? [];
async function online(c) {
  const me = await (await caches.open(PRIVATE + c.identity)).match("/api/me");
  return Date.now() - Number(me?.headers.get("X-Eigen-Cached-At") ?? 0) < KEEP_AGE;
}
/** Eerste stap van bewaren: hoort de app bij deze gebruiker en past het nog? De pagina haalt het bestand daarna zelf op. */
async function keepStart(file) {
  const user = await session(); let c = await config();
  if (c?.identity !== identity(user)) {
    await clear(); c = { identity: identity(user), enabled: true };
    await table("meta", "put", c, "config");
  }
  await rememberUser(user);
  if (await table("meta", "get", "signedOut")) { await clear(); throw new Error("Je bent uitgelogd. Er is niets op dit toestel bewaard."); }
  const files = await kept(), used = files.filter((f) => f.id !== file.id).reduce((n, f) => n + f.grootte, 0);
  if (used + file.grootte > KEEP_BYTES) throw new Error("Samen kunnen je offline bestanden 1 GB zijn. Haal er eerst een weg.");
  if (file.soort === "application/pdf") await (await caches.open(PUBLIC)).addAll(PDF);
  return { cache: keepName(c), key: keepKey(file.id), identity: c.identity };
}
async function keepDone(file, who) {
  const c = await config();
  if (!c || c.identity !== who) { await caches.delete(`${PRIVATE}${who}:bestanden`); throw new Error("De sessie is veranderd. Lokale gegevens zijn gewist."); }
  await table("meta", "put", [...(await kept()).filter((f) => f.id !== file.id), file], "files");
}
async function drop(id) {
  const c = await config(); await table("meta", "put", (await kept()).filter((f) => f.id !== id), "files");
  if (c) await (await caches.open(keepName(c))).delete(keepKey(id));
}
/** Weer verbinding: wat weg is of niet meer van jou, gaat ook hier weg; wat gewijzigd is geeft hij terug om opnieuw op te halen. */
async function keepCheck() {
  const c = await config(), files = await kept(), stale = []; if (!c || !files.length) return stale;
  await session(c);
  if (files.some((f) => f.soort === "application/pdf")) await (await caches.open(PUBLIC)).addAll(PDF);
  for (const f of files) {
    const r = await fetch(`/api/bestanden/${f.id}`, { cache: "no-store", credentials: "same-origin" });
    if ([403, 404].includes(r.status)) await drop(f.id);
    else if (r.ok) { const now = await r.json(); if (now.gewijzigd !== f.gewijzigd || now.grootte !== f.grootte || now.naam !== f.naam) stale.push(now); }
  }
  return stale;
}
/** Zonder verbinding: de lijst met bewaarde bestanden, of een bewaard bestand zelf (ook een stuk ervan, voor video en geluid). */
async function keptResponse(request, c) {
  const url = new URL(request.url), id = Number(/^\/api\/bestanden\/(\d+)\/inhoud\//.exec(url.pathname)?.[1]);
  if (!c || !(id || url.pathname === "/api/bestanden") || !(await online(c))) return null;
  const files = await kept();
  if (!id) {
    const p = url.searchParams, q = (p.get("q") ?? "").toLowerCase();
    if (!files.length || p.has("prullenbak") || p.has("mappen")) return null;
    const hits = files.filter((f) => f.naam.toLowerCase().includes(q)).sort((a, b) => a.naam.localeCompare(b.naam, "nl")), from = Number(p.get("vanaf") ?? 0);
    return json({ offline: true, pad: [], totaal: hits.length, bewaarDagen: 30, items: hits.slice(from, from + Number(p.get("aantal") ?? 100)) });
  }
  if (!files.some((f) => f.id === id)) return null;
  const saved = await (await caches.open(keepName(c))).match(keepKey(id)); if (!saved) return null;
  const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get("range") ?? ""); if (!range) return saved;
  const blob = await saved.blob(), start = Number(range[1]), end = Math.min(blob.size - 1, range[2] ? Number(range[2]) : Infinity), headers = new Headers(saved.headers);
  if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${blob.size}` } });
  headers.set("Content-Range", `bytes ${start}-${end}/${blob.size}`); headers.set("Content-Length", String(end - start + 1));
  return new Response(blob.slice(start, end + 1), { status: 206, headers });
}
async function notify() { for (const client of await self.clients.matchAll()) client.postMessage({ type: "offline-status" }); }
async function session(c) {
  const response = await fetch("/api/me", { cache: "no-store", credentials: "same-origin" });
  if (response.status === 401) { await clear(); throw new Error("Log opnieuw in. Lokale gegevens zijn gewist."); }
  if (!response.ok) throw new Error("Je cloud is nog niet bereikbaar.");
  const user = (await response.json()).user;
  if (c && c.identity !== identity(user)) { await clear(); throw new Error("De sessie is veranderd. Lokale gegevens zijn gewist."); }
  return user;
}
function allowed(path, c) {
  if (!c?.enabled) return false;
  if (path === "/api/me") return true;
  if (c.mail && /^\/api\/mail\/(folders|messages(?:\/\d+)?)$/.test(path)) return true;
  if (c.calendar && /^\/api\/(calendars|events(?:\/\d+)?)$/.test(path)) return true;
  if (c.contacts && path === "/api/contacts") return true;
  if (c.notes && /^\/api\/(notities(?:\/\d+)?|taken(?:\/(?:\d+|lijsten))?)$/.test(path)) return true;
  return c.photos && /^\/api\/photos(?:\/(?:summary|tags|map|\d+\/(?:thumb|annotations)))?$/.test(path);
}
async function limitedBody(stream, maximum) {
  if (!stream) return new Uint8Array();
  const reader = stream.getReader(), chunks = []; let bytes = 0;
  try { for (;;) { const { done, value } = await reader.read(); if (done) break; bytes += value.length; if (bytes > maximum) { await reader.cancel(); return null; } chunks.push(value); } }
  finally { reader.releaseLock(); }
  const out = new Uint8Array(bytes); let offset = 0; for (const b of chunks) { out.set(b, offset); offset += b.length; } return out;
}
async function remember(request, response, c) {
  const max = request.url.endsWith("/thumb") ? 4 * 1024 ** 2 : 2 * 1024 ** 2;
  if (Number(response.headers.get("content-length") ?? 0) > max) return;
  const bytes = await limitedBody(response.body, max); if (!bytes) return;
  cacheWork = cacheWork.catch(() => {}).then(async () => {
    if ((await config())?.identity !== c.identity) return;
    const cache = await caches.open(PRIVATE + c.identity), headers = new Headers(response.headers);
    headers.set("X-Eigen-Cached-At", String(Date.now())); headers.set("Content-Length", String(bytes.length));
    await cache.delete(request); await cache.put(request, new Response(bytes, { headers, status: response.status }));
    const keys = (await cache.keys()).filter((key) => new URL(key.url).pathname !== "/api/me"); let total = 0;
    for (const key of keys) total += Number((await cache.match(key)).headers.get("content-length") ?? 0);
    while (keys.length > MAX_ENTRIES || total > MAX_BYTES) { const oldest = keys.shift(); const r = await cache.match(oldest); total -= Number(r.headers.get("content-length") ?? 0); await cache.delete(oldest); }
  });
  await cacheWork;
}
// Wie je bent: nodig om de app zonder verbinding te kunnen openen.
const rememberUser = async (user) => remember(new Request(new URL("/api/me", self.location.origin)), json({ ok: true, user, mailFrom: user.address }), await config());
async function read(request, event) {
  const path = new URL(request.url).pathname, c = await config();
  if (await table("meta", "get", "signedOut") && !["/api/login/info"].includes(path)) {
    await clear(); await fetch("/api/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
    return json({ error: "Niet ingelogd" }, 401);
  }
  try {
    const response = await fetch(request);
    if (response.status === 401 && path.startsWith("/api/")) { await clear(); await notify(); }
    if (path === "/api/me" && response.ok && c && identity((await response.clone().json()).user) !== c.identity) { await clear(); await notify(); }
    if (allowed(path, c)) {
      if (response.ok) event.waitUntil(remember(request, response.clone(), c));
      else if ([403, 404].includes(response.status)) await (await caches.open(PRIVATE + c.identity)).delete(request);
    }
    return response;
  } catch {
    const file = await keptResponse(request, c); if (file) return file;
    if (allowed(path, c)) {
      const cached = await (await caches.open(PRIVATE + c.identity)).match(request);
      if (cached && Date.now() - Number(cached.headers.get("X-Eigen-Cached-At")) < (path === "/api/me" && ((await kept()).length || await caches.has(PRIVATE + "ereader") || await caches.has(PRIVATE + "later-lezen")) ? KEEP_AGE : MAX_AGE)) {
        const headers = new Headers(cached.headers); headers.set("X-Eigen-Offline", "true"); return new Response(cached.body, { headers, status: cached.status });
      }
    }
    return new Response(JSON.stringify({ error: "Dit is niet offline bewaard. Verbind met je cloud om het op te halen." }), { status: 503, headers: { "content-type": "application/json" } });
  }
}
/** De huisstijl (src/huisstijl): altijd vers, en zonder verbinding zoals hij het laatst was. */
async function huisstijl(request, event) {
  const c = await caches.open(PUBLIC), pad = new URL(request.url).pathname;
  try { const r = await fetch(request); if (r.ok) event.waitUntil(c.put(pad, r.clone()).catch(() => {})); return r; }
  catch { return (await c.match(pad, { ignoreVary: true })) ?? Response.error(); }
}
/** De kaart bij je foto's: na de eerste keer staat hij op dit toestel, tot er een nieuwe versie van de app is. */
async function kaart(request, event) {
  const c = await caches.open(PUBLIC), al = await c.match(request); if (al) return al;
  const r = await fetch(request); if (r.ok) event.waitUntil(c.put(request, r.clone()).catch(() => {})); return r;
}
function editable(method, path) {
  return /^(POST|PATCH|DELETE)$/.test(method) && /^\/api\/events(?:\/\d+)?$/.test(path) || /^(POST|PUT|DELETE)$/.test(method) && /^\/api\/contacts(?:\/[A-Za-z0-9_-]+)?$/.test(path) || /^(PUT|DELETE)$/.test(method) && /^\/api\/mail\/drafts\/[A-Za-z0-9_-]+$/.test(path);
}
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
async function write(request) {
  const saved = request.clone(), path = new URL(request.url).pathname;
  if (path === "/api/logout") {
    await table("meta", "put", true, "signedOut"); await pushUit(); await clear(); // eerst dicht: wat nog loopt zet dan niets terug
    return fetch(request).catch(() => json({ ok: true, localSignOut: true }));
  }
  if (["/api/login/passkey/options", "/api/login/telefoon", "/api/login/telefoon/stop"].includes(path)) return fetch(request);
  if (path === "/api/login" || path === "/api/login/passkey" || path === "/api/login/telefoon/klaar") {
    const response = await fetch(request);
    if (response.status === 200) await table("meta", "put", false, "signedOut"); // 202: nog niet goedgekeurd op de telefoon
    return response;
  }
  if (await table("meta", "get", "signedOut")) return json({ error: "Niet ingelogd" }, 401);
  try { const response = await fetch(request); if (response.status === 401) { await clear(); await notify(); } return response; }
  catch {
    const c = await config();
    if (!c?.enabled || !c.queue || !editable(saved.method, path)) return json({ error: "Deze handeling heeft een verbinding met je cloud nodig." }, 503);
    const existing = await table("queue", "getAll");
    if (existing.length >= 50) return json({ error: "Er staan al 50 wijzigingen in de wachtrij. Verbind eerst met je cloud." }, 507);
    const data = await limitedBody(saved.body, 2 * 1024 ** 2);
    if (!data) return json({ error: "Deze wijziging is te groot om offline te bewaren." }, 413);
    const body = new TextDecoder().decode(data), headers = { "Content-Type": "application/json", "Idempotency-Key": saved.headers.get("idempotency-key") ?? crypto.randomUUID() };
    for (const name of ["If-Match", "If-None-Match"]) if (saved.headers.has(name)) headers[name] = saved.headers.get(name);
    if (saved.method !== "POST" && !path.includes("/drafts/") && !headers["If-Match"] && !(path.startsWith("/api/contacts/") && saved.method === "PUT" && JSON.parse(body || "{}").revision))
      return json({ error: "Haal eerst de nieuwste versie op voordat je dit offline wijzigt." }, 428);
    const id = crypto.randomUUID();
    await table("queue", "put", { id, identity: c.identity, method: saved.method, url: new URL(saved.url).pathname + new URL(saved.url).search, body, headers, created: Date.now(), status: "pending" });
    await notify(); if (self.registration.sync) await self.registration.sync.register("eigen-edits").catch(() => {});
    return json({ ok: true, queued: true, operationId: id }, 202);
  }
}
// ───────── Meldingen op deze computer ─────────
// Een seintje bevat zelf niets; wat er te melden is haalt deze browser op bij je eigen cloud.
async function pushUit() {
  const p = await table("meta", "get", "push"); if (!p) return;
  await table("meta", "put", null, "push");
  await fetch("/api/push/subscriptions/" + p.id, { method: "DELETE", credentials: "same-origin" }).catch(() => {});
  await (await self.registration.pushManager?.getSubscription())?.unsubscribe().catch(() => {});
}
const toon = (titel, { tekst, link, tag, belang }) => self.registration.showNotification(titel, { body: tekst, tag, silent: belang === "stil", requireInteraction: belang === "dringend", icon: "/icon.svg", data: { link } }).catch(() => {}); // toestemming ingetrokken: de lijst in de app klopt dan nog wel
async function toonNieuwe() {
  const p = await table("meta", "get", "push"); let r;
  try { r = await fetch(`/api/meldingen/computer${p ? `?na=${p.na}` : ""}`, { cache: "no-store", credentials: "same-origin" }); } catch { /* geen verbinding */ }
  if (!p || r?.status === 401) { await toon("Log opnieuw in bij je cloud", { tekst: "Daarna krijg je hier weer meldingen.", link: "vandaag", tag: "inloggen" }); return; }
  if (!r?.ok) { await toon("Er is iets nieuws in je cloud", { tekst: "", link: "meldingen", tag: "onbekend" }); return; }
  const { laatste, open, nieuw } = await r.json(), mail = nieuw.filter((m) => m.soort === "mail.nieuw");
  // Wat je intussen ergens anders al zag of deed, hoeft hier niet te blijven staan.
  for (const n of await self.registration.getNotifications()) if (/^m\d+$/.test(n.tag) && !open.includes(Number(n.tag.slice(1)))) n.close();
  // Veel mail tegelijk: één melding in plaats van een rij.
  if (mail.length > 3) await toon(`${mail.length} nieuwe berichten`, { tekst: [...new Set(mail.map((m) => m.titel))].slice(0, 4).join(", "), link: "mail", tag: "mail", belang: mail[0].belang });
  for (const m of nieuw) if (mail.length <= 3 || m.soort !== "mail.nieuw") await toon(m.titel, { ...m, tag: `m${m.id}` });
  await table("meta", "put", { ...p, na: Math.max(p.na, laatste) }, "push");
  for (const c of await self.clients.matchAll()) c.postMessage({ type: "melding" });
}
let toonBeurt = Promise.resolve();
self.addEventListener("push", (event) => { toonBeurt = toonBeurt.catch(() => {}).then(toonNieuwe); event.waitUntil(toonBeurt); });
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = "/#" + (event.notification.data?.link ?? "meldingen");
  event.waitUntil((async () => {
    const [open] = await self.clients.matchAll({ type: "window" });
    if (open) { try { await open.navigate(url); await open.focus(); return; } catch { /* dan een nieuw venster */ } }
    await self.clients.openWindow(url);
  })());
});
async function syncQueue() {
  if (syncing) return syncing;
  syncing = (async () => {
    const c = await config(); if (!c?.queue) return;
    await session(c);
    const rows = await table("queue", "getAll"); rows.sort((a, b) => a.created - b.created);
    for (const row of rows) {
      if (row.status !== "pending" || row.identity !== c.identity) continue;
      if ((await config())?.identity !== c.identity) return;
      const response = await fetch(row.url, { method: row.method, headers: row.headers, body: row.body || (row.method === "DELETE" ? "{}" : undefined), credentials: "same-origin" });
      if (response.status === 401) { await clear(); return; }
      if (response.ok) await table("queue", "delete", row.id);
      else if (response.status >= 500 || response.status === 429) return;
      else { row.status = [409, 412, 428].includes(response.status) ? "conflict" : "failed"; row.error = (await response.json().catch(() => ({}))).error ?? `HTTP ${response.status}`; await table("queue", "put", row); }
    }
  })().finally(async () => { syncing = undefined; await notify(); });
  return syncing;
}
self.addEventListener("install", (event) => event.waitUntil(caches.open(PUBLIC).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", (event) => event.waitUntil((async () => { for (const name of await caches.keys()) if (name.startsWith("eigen-shell-") && name !== PUBLIC || name === PRIVATE + "podcasts" /* bestaat niet meer: de geluiden weg van dit toestel */) await caches.delete(name); await self.clients.claim(); })()));
self.addEventListener("fetch", (event) => {
  const request = event.request, url = new URL(request.url); if (url.origin !== self.location.origin) return;
  if (request.method === "GET" && url.pathname.startsWith("/api/")) event.respondWith(read(request, event));
  else if (url.pathname.endsWith("/upload")) return; // grote bestanden rechtstreeks: hier zou het hele bestand in het geheugen komen
  else if (request.method !== "GET" && url.pathname.startsWith("/api/")) event.respondWith(write(request));
  else if (request.method === "GET" && url.pathname.startsWith("/kaart/")) event.respondWith(kaart(request, event));
  else if (request.method === "GET" && /^\/huisstijl(\.css|\.json|\/logo)$/.test(url.pathname)) event.respondWith(huisstijl(request, event));
  else if (request.method === "GET" && (SHELL.includes(url.pathname) || /^\/(fonts|uitbreidingen)\//.test(url.pathname) || PDF.includes(url.pathname) || url.pathname === "/pdf/pdf-lib.min.mjs")) event.respondWith(fetch(request).catch(async () => (await caches.open(PUBLIC)).match(request, { ignoreVary: true }) ?? Response.error()));
});
self.addEventListener("sync", (event) => { if (event.tag === "eigen-edits") event.waitUntil(syncQueue()); });
self.addEventListener("message", (event) => {
  event.waitUntil((async () => {
    let value;
    try {
      const message = event.data ?? {};
      if (message.type === "clear") { await clear(); value = { ok: true }; }
      else if (message.type === "configure") {
        const user = await session(), current = await config();
        if (current?.identity !== identity(user)) await clear();
        const choices = message.choices ?? {};
        await table("meta", "put", { identity: identity(user), enabled: true, mail: !!choices.mail, calendar: !!choices.calendar, contacts: !!choices.contacts, notes: !!choices.notes, photos: !!choices.photos, queue: !!choices.queue }, "config");
        // Seed the account identity needed when reopening the shell offline.
        await rememberUser(user);
        value = { ok: true };
      } else if (message.type === "sync") { await syncQueue(); value = { ok: true }; }
      else if (message.type === "push-aan") { await table("meta", "put", message.push, "push"); value = { ok: true }; }
      else if (message.type === "uitbreidingen") { await bewaarUitbreidingen(message.ids); value = { ok: true }; }
      else if (message.type === "keep-start") value = await keepStart(message.file);
      // Een boek op dit toestel bewaren: dan moet de app zelf ook zonder verbinding open kunnen.
      else if (message.type === "keep-app") { await keepStart({ id: 0, grootte: 0 }); value = { ok: true }; }
      else if (message.type === "keep-done") { await keepDone(message.file, message.identity); value = { ok: true }; }
      else if (message.type === "keep-drop") { await drop(message.id); value = { ok: true }; }
      else if (message.type === "keep-check") value = await keepCheck();
      else if (message.type === "kept") value = await kept();
      else if (message.type === "discard") { await table("queue", "delete", message.id); value = { ok: true }; }
      else if (message.type === "status") value = { config: await config(), queue: await table("queue", "getAll") };
      else throw new Error("Onbekende handeling");
      event.ports[0]?.postMessage({ value }); if (message.type !== "status") await notify();
    } catch (error) { event.ports[0]?.postMessage({ error: error.message }); }
  })());
});
