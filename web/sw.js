/* Offline data is explicit, account-scoped, bounded, and cleared on sign-out or session invalidation. */
// Welke bestanden de app zonder verbinding nodig heeft (SHELL) en de naam van die verzameling (PUBLIC) zet de server
// hierboven, uit de bestanden zelf (src/webschil.ts). Niet met de hand bijhouden.
const { naam: PUBLIC, bestanden: SHELL, uitbreidingen: UITBREIDINGEN } = self.EIGEN_SCHIL;
const PRIVATE = "eigen-private-", MAX_ENTRIES = 1500, MAX_BYTES = 300 * 1024 ** 2, MAX_AGE = 7 * 24 * 3600_000; // zo lang blijft de app zonder verbinding te lezen (keuze van Rene)
// Bestanden die je zelf offline bewaart: leesbaar tot 30 dagen na het laatste contact met je cloud (dat is de leeftijd van /api/me).
const KEEP_BYTES = 1024 ** 3, KEEP_AGE = 30 * 24 * 3600_000, PDF = ["/pdf/aanvulling.js", "/pdf/worker.js", "/pdf/pdf.min.mjs", "/pdf/pdf.worker.min.mjs"];
// Hoe lang we op je cloud wachten als er iets op dit toestel staat: daarna laten we dat zien. Weten we al dat hij weg is, dan korter.
const GEDULD = 8000, KORT = 2000, SCHERM = 4000, wacht = (ms) => new Promise((r) => setTimeout(r, ms));
/** 502, 503, 504 en verder: de cloud zelf is er niet (de webserver ervoor antwoordt), of kan er nu niet bij. */
const storing = (r) => r.status >= 502, vanCloud = (r) => !!r.headers.get("content-type")?.includes("json");
let cacheWork = Promise.resolve(), cloudWeg = false, schermTot = 0, vullen, bewaardTeller = 0;
async function zetWeg(aan) { if (!aan) schermTot = 0; if (cloudWeg !== aan) { cloudWeg = aan; await notify(); } }
const database = new Promise((resolve, reject) => {
  const open = indexedDB.open("eigen-offline-v1", 1);
  open.onupgradeneeded = () => { open.result.createObjectStore("meta"); open.result.createObjectStore("queue", { keyPath: "id" }); };
  open.onsuccess = () => resolve(open.result); open.onerror = () => reject(open.error);
});
/** De wachtrij en de namen van je offline bestanden gaan op slot de tabel in en komen er open uit (sw-slot.js). */
async function table(store, method, value, key) {
  if (method === "put" && metSlot(store, key)) value = await rijDicht(store, value);
  const uit = await rauw(store, method, value, key), open = metSlot(store, value);
  return !open ? uit : method === "getAll" ? (await Promise.all(uit.map((r) => rijOpen(store, r)))).filter(Boolean) : method === "get" ? rijOpen(store, uit) : uit;
}
async function rauw(store, method, value, key) {
  const db = await database, tx = db.transaction(store, ["get", "getAll"].includes(method) ? "readonly" : "readwrite");
  const request = tx.objectStore(store)[method](...(value === undefined ? [] : key === undefined ? [value] : [value, key]));
  return new Promise((resolve, reject) => { tx.oncomplete = () => resolve(request.result); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
}
const config = () => table("meta", "get", "config");
const zelfde = (c, user) => c.identity.startsWith(`${user.cloudInstance ?? "legacy"}:${user.id}:`);
const identity = (user) => `${user.cloudInstance ?? "legacy"}:${user.id}:${user.sessionGeneration ?? 0}`;
/** Alles van dit toestel. `houd`: alleen de aanmelding is verlopen; wat je nog niet kon bijwerken blijft dan staan voor als je weer inlogt. */
async function clear(houd = false) {
  await table("meta", "put", null, "config"); await zetKept([]); await table("meta", "put", null, "voorraad"); await cacheWork.catch(() => {});
  // Wat de pagina's zelf onthielden (web/shared/lade.js), zoals een route die nog loopt, blijft staan als je alleen opnieuw moet inloggen.
  for (const name of await caches.keys()) if (name.startsWith(PRIVATE) && !(houd && name === `${PRIVATE}lade`)) await caches.delete(name);
  slotVergeten(); if (!houd) { await table("queue", "clear"); await table("meta", "put", null, "nummers"); await slotWeg(); }
  vergeetZoeklijst();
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
const kept = async () => { const dicht = await table("meta", "get", "bewaard"); return (dicht?.length ? dicht : await table("meta", "get", "files")) ?? []; };
/** Met slot staat de lijst op een eigen plek, en is `files` leeg: ga je terug naar een vorige versie van de cloud, dan loopt die er niet op vast. */
const zetKept = async (lijst) => { const slot = lijst.length && await slotGeheim(); await table("meta", "put", slot ? lijst : [], "bewaard"); await table("meta", "put", slot ? [] : lijst, "files"); };
/** Hoe lang geleden had dit toestel voor het laatst contact met je cloud? Zo oud is /api/me. */
async function online(c, max = KEEP_AGE) {
  const me = await (await kast(c)).match("/api/me");
  return Date.now() - Number(me?.headers.get("X-Eigen-Cached-At") ?? 0) < max;
}
/** Eerste stap van bewaren: hoort de app bij deze gebruiker en past het nog? De pagina haalt het bestand daarna zelf op. */
async function keepStart(file) {
  const user = await session(); let c = await config();
  if (c?.identity !== identity(user)) {
    await clear(!c || zelfde(c, user)); c = { identity: identity(user), enabled: true };
    await table("meta", "put", c, "config");
  }
  await rememberUser(user);
  if (await table("meta", "get", "signedOut")) { await clear(); throw new Error("Je bent uitgelogd. Er is niets op dit toestel bewaard."); }
  const files = await kept(), used = files.filter((f) => f.id !== file.id).reduce((n, f) => n + f.grootte, 0);
  if (used + file.grootte > KEEP_BYTES) throw new Error("Samen kunnen je offline bestanden 1 GB zijn. Haal er eerst een weg.");
  if (file.soort === "application/pdf") await (await caches.open(PUBLIC)).addAll(PDF);
  return { cache: keepName(c), key: keepKey(file.id), identity: c.identity, geheim: await vakGeheim(keepName(c)) };
}
async function keepDone(file, who) {
  const c = await config();
  if (!c || c.identity !== who) { await caches.delete(`${PRIVATE}${who}:bestanden`); throw new Error("De sessie is veranderd. Lokale gegevens zijn gewist."); }
  await opBeurt(async () => zetKept([...(await kept()).filter((f) => f.id !== file.id), file]));
}
async function drop(id) {
  const c = await config(); await opBeurt(async () => zetKept((await kept()).filter((f) => f.id !== id)));
  if (c) await (await vakVan(keepName(c))).delete(keepKey(id));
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
  const vak = await vakVan(keepName(c)), range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get("range") ?? ""); if (!range) return await vak.match(keepKey(id)) ?? null;
  const saved = await vak.deel(keepKey(id)); if (!saved) return null;
  const { grootte } = saved, start = Number(range[1]), end = Math.min(grootte - 1, range[2] ? Number(range[2]) : Infinity), headers = new Headers(saved.headers);
  if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${grootte}` } });
  headers.set("Content-Range", `bytes ${start}-${end}/${grootte}`); headers.set("Content-Length", String(end - start + 1));
  return new Response(saved.stroom(start, end), { status: 206, headers });
}
async function notify() { for (const client of await self.clients.matchAll()) client.postMessage({ type: "offline-status" }); }
async function session(c) {
  const response = await fetch("/api/me", { cache: "no-store", credentials: "same-origin" });
  if (response.status === 401) { await clear(true); throw new Error("Log opnieuw in. Lokale gegevens zijn gewist."); }
  if (!response.ok) throw new Error("Je cloud is nog niet bereikbaar.");
  const user = (await response.json()).user;
  if (c && c.identity !== identity(user)) { await clear(zelfde(c, user)); throw new Error("De sessie is veranderd. Lokale gegevens zijn gewist."); }
  return user;
}
function allowed(path, c) {
  if (!c?.enabled) return false;
  if (/^\/api\/(me|postvakken|omgevingen|zoeken\/wijzer)$/.test(path)) return true; // nodig om de app te openen, en om er iets in te vinden
  if (c.mail && /^\/api\/mail\/(folders|drafts|outbox|messages(?:\/\d+)?)$/.test(path)) return true;
  if (c.calendar && /^\/api\/(calendars|events(?:\/\d+)?)$/.test(path)) return true;
  if (c.contacts && /^\/api\/(contacts|adresboeken)$/.test(path)) return true;
  if (c.notes && /^\/api\/(notities(?:\/\d+)?|taken(?:\/(?:\d+|lijsten))?)$/.test(path)) return true;
  if (c.work && /^\/api\/(klanten(?:\/[0-9a-f-]{36})?|uren(?:\/(?:klok|inzicht|voorstellen))?|ritten|facturen|inkoop)$/.test(path)) return true;
  if (c.files && /^\/api\/bestanden(?:\/\d+|\/gedeeld)?$/.test(path)) return true;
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
    const cache = await kast(c), headers = new Headers(response.headers);
    headers.set("X-Eigen-Cached-At", String(Date.now())); headers.set("Content-Length", String(bytes.length));
    await cache.delete(request); await cache.put(request, new Response(bytes, { headers, status: response.status }));
    if (++bewaardTeller % 50 !== 1) return; // opruimen hoeft niet bij elk antwoord
    const keys = (await cache.keys()).filter((key) => new URL(key.url).pathname !== "/api/me"); let total = 0;
    for (const key of keys) total += Number(key.headers.get("content-length") ?? 0);
    while (keys.length > MAX_ENTRIES || total > MAX_BYTES) { const oldest = keys.shift(); total -= Number(oldest.headers.get("content-length") ?? 0); await cache.delete(oldest); }
  });
  await cacheWork;
}
// Wie je bent: nodig om de app zonder verbinding te kunnen openen.
const rememberUser = async (user) => remember(new Request(new URL("/api/me", self.location.origin)), json({ ok: true, user, mailFrom: user.address }), await config());
async function read(request, event) {
  const c = await config(), hier = c?.queue ? await alleenHier(request, c) : null; if (hier?.response) return hier.response;
  const r = await ophalen(hier?.request ?? request, event, c); return bovenop(hier?.request ?? request, r, c);
}
async function ophalen(request, event, c) {
  const path = new URL(request.url).pathname;
  if (await table("meta", "get", "signedOut") && !["/api/login/info"].includes(path)) {
    await clear(); await fetch("/api/logout", { method: "POST", credentials: "same-origin" }).catch(() => {});
    return json({ error: "Niet ingelogd" }, 401);
  }
  const zoekt = path === "/api/zoeken" && !!c?.enabled; // zoeken in wat hier staat: sw-zoeken.js
  const echt = (async () => {
    const response = await fetch(request);
    if (storing(response)) throw Object.assign(new Error("storing"), { response });
    if (path.startsWith("/api/")) { if (cloudWeg) event.waitUntil(werkBij().catch(() => {})); event.waitUntil(zetWeg(false)); }
    if (response.status === 401 && path.startsWith("/api/")) { await clear(true); await notify(); }
    if (path === "/api/me" && response.ok && c && identity((await response.clone().json()).user) !== c.identity) { await clear(zelfde(c, (await response.clone().json()).user)); await notify(); }
    if (allowed(path, c)) {
      if (response.ok) event.waitUntil(remember(request, response.clone(), c));
      else if ([403, 404].includes(response.status)) await (await kast(c)).delete(request);
    }
    return response;
  })();
  const bewaard = async () => {
    if (zoekt) { const uit = await zoekHier(request, c).catch((e) => console.error("zoeken op dit toestel:", e)); if (uit) event.waitUntil(zetWeg(true)); return uit; }
    const mappen = path === "/api/bestanden" && allowed(path, c) ? await uitVoorraad(request, c) : null; // de map zelf gaat voor de lijst met wat je offline bewaarde
    const oud = mappen ?? await keptResponse(request, c) ?? (allowed(path, c) ? await uitVoorraad(request, c) : null);
    if (oud) event.waitUntil(zetWeg(true)); return oud && gelezen(request, oud, c);
  };
  try {
    if (!allowed(path, c) && !zoekt) {
      // Weten we dat je cloud weg is, dan niet eindeloos op iets wachten wat hier toch niet staat.
      const r = cloudWeg && path.startsWith("/api/") ? await Promise.race([echt, wacht(GEDULD)]) : await echt; if (r) return r;
      throw new Error("stil");
    }
    const optijd = await Promise.race([echt, wacht(zoekt ? zoekGeduld(request) : cloudWeg ? KORT : GEDULD)]); if (optijd) return optijd;
    const oud = await bewaard(); if (!oud) return await echt;
    event.waitUntil(echt.catch(() => {})); return oud; // komt het antwoord alsnog, dan staat het klaar voor de volgende keer
  } catch (e) {
    if (e.name === "AbortError") throw e;
    const oud = await bewaard(); if (oud) return oud;
    if (e.response && vanCloud(e.response)) return e.response;
    event.waitUntil(zetWeg(true));
    return json({ error: path === "/api/zoeken" && !c?.enabled ? "Zoeken kan weer zodra er verbinding is. Zet bij Instellingen Offline op dit apparaat aan, dan kan het ook zonder." : "Dit is niet offline bewaard. Verbind met je cloud om het op te halen." }, 503);
  }
}
/** Een nieuwe versie begint met een lege verzameling: haal de huisstijl dan meteen op, anders is hij zonder verbinding weg. Lukt het niet, dan later. */
const huisstijlMee = (c) => Promise.all(["/huisstijl.css", "/huisstijl.json", "/huisstijl/logo"].map(async (pad) => { try { const r = await fetch(pad, { cache: "no-cache", signal: AbortSignal.timeout(5000) }); if (r.ok) await c.put(pad, r); } catch { /* later */ } }));
/** De huisstijl (src/huisstijl): vers als je cloud vlot antwoordt, en anders zoals hij het laatst was. */
async function huisstijl(request, event) {
  const c = await caches.open(PUBLIC), pad = new URL(request.url).pathname;
  const echt = fetch(request).then((r) => { if (storing(r)) throw new Error("stil"); if (r.ok) event.waitUntil(c.put(pad, r.clone()).catch(() => {})); return r; });
  echt.catch(() => {});
  const oud = async () => c.match(pad, { ignoreVary: true });
  // Nooit lang op wachten: de pagina tekent pas als de kleuren er zijn. Is er niets bewaard, dan gewoon de kleuren van Eigen Cloud.
  try { return (Date.now() < schermTot ? null : await Promise.race([echt, wacht(KORT)])) ?? await oud() ?? Response.error(); } catch { return await oud() ?? Response.error(); }
}
/**
 * Wat er op dit toestel staat en deze vraag beantwoordt: precies dezelfde vraag, of een ruimere (de hele agenda van deze maanden
 * voor alleen vandaag, alle taken voor één lijst). Bij meer dan één telt het nieuwste.
 */
async function uitVoorraad(request, c) {
  const cache = await kast(c), url = new URL(request.url), hits = [];
  const lang = url.pathname === "/api/me" && ((await kept()).length || await caches.has(PRIVATE + "ereader") || await caches.has(PRIVATE + "later-lezen"));
  if (!await online(c, lang ? KEEP_AGE : MAX_AGE)) return null;
  for (const key of await cache.keys()) {
    const ander = new URL(key.url); if (ander.pathname !== url.pathname) continue;
    hits.push({ key, op: Number(key.headers.get("X-Eigen-Cached-At")), ander });
  }
  const los = /^\/api\/(taken|events)\/(\d+)$/.exec(url.pathname);
  if (!hits.length && los) { const x = await losUitVoorraad(c, los[1], los[2]); return x && json(x); }
  const bericht = /^\/api\/mail\/messages\/\d+$/.test(url.pathname); // in welk postvak het zit staat soms in de vraag
  for (const { key, ander } of hits.sort((a, b) => b.op - a.op)) {
    const zelfde = bericht || ander.search === url.search, r = (zelfde || ruimer(url, ander)) && await cache.match(key); if (!r) continue;
    if (zelfde) { const headers = new Headers(r.headers); headers.set("X-Eigen-Offline", "true"); return new Response(r.body, { headers, status: r.status }); }
    const deel = neemDeel(url, ander, await r.json(), await omgevingVan(url, c));
    if (deel) { const uit = json(deel); uit.headers.set("X-Eigen-Offline", "true"); return uit; }
  }
  return null;
}
/** Per lijst: welke filters we hier zelf kunnen toepassen. Staat er een ander filter in de vraag, dan moet dat in de bewaarde vraag hetzelfde zijn. */
const ZELF = { "/api/events": ["from", "to"], "/api/taken": ["aantal", "vanaf", "van", "tot", "lijst", "omgeving"], "/api/notities": ["aantal", "vanaf", "omgeving"], "/api/mail/messages": ["limit", "omgeving"], "/api/uren": ["van", "tot", "aantal"], "/api/uren/voorstellen": ["van", "tot"], "/api/facturen": ["vandaag"], "/api/bestanden": ["aantal", "vanaf", "omgeving"], "/api/photos": ["limit", "omgeving"] };
/** Bij deze lijsten zegt je cloud per regel in welke omgeving hij hoort. */
const PER_RIJ = { "/api/notities": "notitie", "/api/bestanden": "bestand", "/api/photos": "foto" };
/** Staat er een omgeving in de vraag: hoort dit ding daar? Zo zegt web/features/omgevingen.js het ook. Zonder omgeving hoort alles; null = dat weten we hier niet.
 * `rij` = de regel zelf, voor wat niet bij je omgevingen in de lijst staat (PER_RIJ). null als omgeving is je vaste; zegt de regel niets, dan hoort hij er niet bij. */
async function omgevingVan(url, c) {
  const id = Number(url.searchParams.get("omgeving")); if (!id) return () => true;
  const alle = await omgevingen(c), plek = alle && plekIn(alle); return plek && ((soort, ding, rij) => plek(soort, ding, rij) === id);
}
/** Je omgevingen zoals ze op dit toestel staan, met wat je hier net maakte. */
async function omgevingen(c) {
  const r = await (await kast(c)).match("/api/omgevingen"); return r ? overOmgevingen(await r.json(), await wachtend(c)) : null;
}
const plekIn = ({ lijst, dingen }) => (soort, ding, rij) => (rij ? (rij.omgeving === undefined ? undefined : rij.omgeving ?? lijst[0]?.id) : dingen[soort]?.find((d) => d.id === Number(ding ?? 0))?.omgeving ?? lijst[0]?.id);
function ruimer(vraag, ander) {
  const zelf = ZELF[vraag.pathname]; if (!zelf) return false;
  if (ander.searchParams.has("omgeving") && ander.searchParams.get("omgeving") !== vraag.searchParams.get("omgeving")) return false;
  const rest = (u) => [...u.searchParams].filter(([k]) => !zelf.includes(k)).sort().join("&");
  return rest(vraag) === rest(ander);
}
function neemDeel(vraag, ander, data, hoort) {
  if (!hoort) return null;
  const v = vraag.searchParams, a = ander.searchParams, getal = (p, k, anders) => Number(p.get(k) ?? anders);
  if (vraag.pathname === "/api/events") {
    const van = getal(v, "from"), tot = getal(v, "to");
    return getal(a, "from") <= van && getal(a, "to") >= tot ? data.filter((e) => e.occurrence_start < tot && Math.max(e.occurrence_end, e.occurrence_start + 1) > van) : null;
  }
  if (vraag.pathname === "/api/mail/messages") return getal(a, "limit", 50) >= getal(v, "limit", 50) ? data.filter((m) => hoort("postvak", m.postvak)).slice(0, getal(v, "limit", 50)) : null;
  if (vraag.pathname === "/api/photos") return getal(a, "limit", 100) >= getal(v, "limit", 100) ? data.filter((f) => !v.has("omgeving") || hoort("foto", f.id, f)).slice(0, getal(v, "limit", 100)) : null;
  if (vraag.pathname === "/api/facturen") return data;
  if (vraag.pathname.startsWith("/api/uren")) {
    if ((a.get("van") ?? "0") > (v.get("van") ?? "0") || (a.get("tot") ?? "9") < (v.get("tot") ?? "9") || data.totaal > data.items.length) return null;
    const items = data.items.filter((u) => (!v.has("van") || u.dag >= v.get("van")) && (!v.has("tot") || u.dag <= v.get("tot")));
    return { ...data, ...(vraag.pathname === "/api/uren" ? urenSom(items) : {}), items: items.slice(0, getal(v, "aantal", 200)) };
  }
  // Taken en notities per bladzijde: alleen uit een lijst die vooraan begint en zelf geen filter heeft.
  if (getal(a, "vanaf", 0) || ["van", "tot", "lijst"].some((k) => a.has(k))) return null;
  const compleet = data.items.length >= data.totaal, vanaf = getal(v, "vanaf", 0), aantal = getal(v, "aantal", 100), lijst = v.get("lijst");
  const filter = ["van", "tot", "lijst"].some((k) => v.has(k)) || v.has("omgeving") && !a.has("omgeving");
  if (!compleet && (filter || vanaf + aantal > data.items.length)) return null;
  const items = data.items.filter((t) => (!v.has("van") || t.datum && t.datum >= v.get("van")) && (!v.has("tot") || t.datum && t.datum <= v.get("tot")) && (!lijst || String(t.lijst ?? "geen") === lijst) && (vraag.pathname === "/api/taken" ? hoort("takenlijst", t.lijst) : !v.has("omgeving") || hoort(PER_RIJ[vraag.pathname], t.id, t)));
  return { ...data, totaal: filter ? items.length : data.totaal, items: items.slice(vanaf, vanaf + aantal) };
}
/** Alvast ophalen wat je zonder verbinding nodig hebt, ook als je dat scherm nog niet opende. Alleen als er iets veranderd is. */
function vul(mail = {}) {
  return vullen ??= (async () => {
    const c = await config(); if (!c?.enabled) return;
    const haal = async (pad) => {
      const request = new Request(new URL(pad, self.location.origin), { credentials: "same-origin" });
      if (!allowed(new URL(request.url).pathname, c)) return null;
      const r = await fetch(request, { cache: "no-store" }); if (!r.ok) return null;
      await remember(request, r.clone(), c); return r.json();
    };
    const r = await fetch("/api/stand", { cache: "no-store", credentials: "same-origin" }); if (!r.ok) return;
    const nu = new Date(), delen = await r.json(), stand = JSON.stringify([delen, c, nu.toDateString(), PUBLIC]), vorige = await table("meta", "get", "voorraad");
    if (vorige?.stand === stand && Date.now() - vorige.op < 12 * 3600_000) return;
    const maand = (n, dag) => new Date(nu.getFullYear(), nu.getMonth() + n, dag).getTime(), van = maand(-1, -7), tot = maand(4, 8), JAAR = 395 * 24 * 3600_000;
    // Eerst wat verder weg ligt, om in te zoeken en te bladeren; de maanden rond nu het laatst, dan telt die als het nieuwste.
    for (const pad of ["/api/me", "/api/postvakken", "/api/calendars", `/api/events?from=${maand(1, 1) - JAAR}&to=${maand(1, 1)}`, `/api/events?from=${maand(2, 1)}&to=${maand(2, 1) + JAAR}`, `/api/events?from=${van}&to=${tot}`, "/api/taken/lijsten", "/api/taken?aantal=200", "/api/contacts", "/api/adresboeken", "/api/mail/drafts", "/api/mail/outbox"]) await haal(pad);
    if (c.work && (await session()).onderdelen?.includes("werk")) {
      const dag = (n) => { const d = new Date(nu.getFullYear(), nu.getMonth(), nu.getDate() + n, 12); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
      for (const pad of ["/api/klanten", "/api/uren/klok", `/api/uren/inzicht?jaar=${nu.getFullYear()}`, `/api/uren?van=${dag(-60)}&tot=${dag(30)}&aantal=500`, `/api/uren/voorstellen?van=${dag(-60)}&tot=${dag(30)}&tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`, `/api/facturen?wat=open&aantal=1&vandaag=${dag(0)}`, "/api/inkoop?aantal=1"]) await haal(pad);
    }
    const cache = await kast(c), bewaard = async (pad) => (await cache.match(pad))?.json();
    // De tekst van een notitie alleen opnieuw halen als er iets aan veranderde.
    for (const n of (await haal("/api/notities?aantal=200"))?.items ?? []) { const oud = await bewaard(`/api/notities/${n.id}`), { begin, omgeving, ...rest } = n; if (!oud || Object.keys(rest).some((k) => !gelijk(rest[k], oud[k]))) await haal(`/api/notities/${n.id}`); }
    // Alle schermen en instellingen, om in te zoeken (sw-zoeken.js). Die veranderen alleen met een nieuwe versie; één keer per dag is genoeg.
    if (vorige?.wijzer !== `${PUBLIC} ${nu.toDateString()}` || !await cache.match("/api/zoeken/wijzer")) await haal("/api/zoeken/wijzer");
    // Met meer postvakken vraagt de app ze samen op; `mail` is dan dat adres (offline.js).
    const vak = /^\?postvak=(alle|\d+)$/.test(mail.postvak ?? "") ? mail.postvak.replace("?", "&") : "";
    await haal(`/api/mail/folders${vak && `?${vak.slice(1)}`}`);
    // De aantallen per map kunnen we hier niet uitrekenen; berichten en taken per omgeving wel (omgevingVan).
    const omg = (await haal("/api/omgevingen"))?.lijst ?? []; if (omg.length > 1) for (const o of omg) await haal(`/api/mail/folders?${vak && `${vak.slice(1)}&`}omgeving=${o.id}`);
    for (const [map, aantal] of [["inbox", 200], ["archive", 100], ["sent", 50]]) for (const m of await haal(`/api/mail/messages?folder=${map}&limit=${aantal}${vak}`) ?? []) {
      // Een bericht verandert niet meer: wat er al staat halen we niet nog eens. /bekijk laat het ongelezen.
      const pad = `/api/mail/messages/${m.id}`; if (await cache.match(pad)) continue;
      const r = await fetch(`${pad}/bekijk`, { cache: "no-store", credentials: "same-origin" }); if (r.status === 404) continue; if (!r.ok) return;
      await remember(new Request(new URL(pad, self.location.origin)), r, c);
    }
    if (c.files) {
      const pad = (map) => `/api/bestanden?${new URLSearchParams({ sorteer: "naam", aantal: 200, vanaf: 0, ...(map ? { map } : {}) })}`;
      // Laag voor laag, eerst de bovenste mappen. Is er in je bestanden niets veranderd, dan staan ze er nog.
      if (vorige?.bestanden !== `${delen.bestanden} ${delen.omgevingen}` || !await cache.match(pad())) { const rij = [null]; for (let i = 0; i < rij.length && i < 80; i++) rij.push(...((await haal(pad(rij[i])))?.items ?? []).filter((x) => x.isMap).map((x) => x.id)); }
    }
    for (const f of (await haal("/api/photos?limit=500") ?? []).slice(0, 60)) {
      const pad = `/api/photos/${f.id}/thumb${f.bewerkt ? `?v=${f.bewerkt}` : ""}`; if (!f.has_thumb || await cache.match(pad)) continue;
      const request = new Request(new URL(pad, self.location.origin), { credentials: "same-origin" }), r = await fetch(request); if (r.ok) await remember(request, r, c);
    }
    await table("meta", "put", { stand, op: Date.now(), bestanden: `${delen.bestanden} ${delen.omgevingen}`, wijzer: `${PUBLIC} ${nu.toDateString()}` }, "voorraad");
  })().catch(() => { /* geen verbinding: de volgende keer weer */ }).finally(() => { vullen = undefined; });
}
/** De app zelf: het nieuwste van je cloud, en anders (geen verbinding, een storing, of te traag) wat er op dit toestel staat. */
async function scherm(request) {
  const oud = async () => (await caches.open(PUBLIC)).match(request, { ignoreVary: true, ignoreSearch: request.mode === "navigate" });
  // Net bleek je cloud weg: dan ook de rest van de app van dit toestel, zodat alles bij elkaar hoort en het openen niet telkens wacht.
  if (Date.now() < schermTot) { const r = await oud(); if (r) return r; }
  const echt = fetch(request); let mis;
  try {
    const r = request.mode === "navigate" ? await Promise.race([echt, wacht(SCHERM)]) : await echt;
    if (r && r.status < 500) return r;
    mis = r;
  } catch { mis = Response.error(); }
  const r = await oud(); if (!r) return mis ?? echt;
  echt.catch(() => {}); schermTot = Date.now() + 15_000; return r;
}
/** De kaart bij je foto's: na de eerste keer staat hij op dit toestel, tot er een nieuwe versie van de app is. */
async function kaart(request, event) {
  const c = await caches.open(PUBLIC), al = await c.match(request); if (al) return al;
  const r = await fetch(request); if (r.ok) event.waitUntil(c.put(request, r.clone()).catch(() => {})); return r;
}
const json = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
async function write(request) {
  const path = new URL(request.url).pathname;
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
  const c = await config(), bewaard = await wijzig(request, c); if (bewaard) return bewaard;
  try {
    const response = await fetch(request); if (response.status === 401) { await clear(true); await notify(); }
    if (storing(response) && !vanCloud(response)) throw new Error("storing");
    await zetWeg(false); return response;
  } catch { return json({ error: "Deze handeling heeft een verbinding met je cloud nodig." }, 503); }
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
  // Wat een vorige versie van de app nog had klaarstaan.
  for (const row of (await table("queue", "getAll")).filter((r) => !r.soort && r.status === "pending").sort((a, b) => a.created - b.created)) {
    const user = await session(); if (!row.identity.startsWith(`${user.cloudInstance ?? "legacy"}:${user.id}:`)) { await table("queue", "delete", row.id); continue; }
    const response = await fetch(row.url, { method: row.method, headers: row.headers, body: row.body || (row.method === "DELETE" ? "{}" : undefined), credentials: "same-origin" });
    if (response.ok) await table("queue", "delete", row.id); else if (response.status >= 500 || response.status === 429 || response.status === 401) return;
    else await table("queue", "put", { ...row, status: "failed", error: (await response.json().catch(() => ({}))).error ?? `HTTP ${response.status}` });
  }
  await werkBij();
}
self.addEventListener("install", (event) => event.waitUntil(caches.open(PUBLIC).then(async (c) => { await c.addAll(SHELL); await huisstijlMee(c); }).then(() => self.skipWaiting())));
self.addEventListener("activate", (event) => event.waitUntil((async () => { for (const name of await caches.keys()) if (name.startsWith("eigen-shell-") && name !== PUBLIC || name === PRIVATE + "podcasts" /* bestaat niet meer: de geluiden weg van dit toestel */) await caches.delete(name); await self.clients.claim(); })()));
self.addEventListener("fetch", (event) => {
  const request = event.request, url = new URL(request.url); if (url.origin !== self.location.origin) return;
  if (request.method === "GET" && url.pathname.startsWith("/api/")) event.respondWith(read(request, event));
  else if (url.pathname.endsWith("/upload")) return; // grote bestanden rechtstreeks: hier zou het hele bestand in het geheugen komen
  else if (request.method !== "GET" && url.pathname.startsWith("/api/")) event.respondWith(write(request));
  else if (request.method === "GET" && url.pathname.startsWith("/kaart/")) event.respondWith(kaart(request, event));
  else if (request.method === "GET" && /^\/huisstijl(\.css|\.json|\/logo)$/.test(url.pathname)) event.respondWith(huisstijl(request, event));
  else if (request.method === "GET" && (SHELL.includes(url.pathname) || /^\/(fonts|uitbreidingen)\//.test(url.pathname) || PDF.includes(url.pathname) || url.pathname === "/pdf/pdf-lib.min.mjs")) event.respondWith(scherm(request));
});
self.addEventListener("sync", (event) => { if (event.tag === "eigen-edits") event.waitUntil(syncQueue()); });
self.addEventListener("message", (event) => {
  event.waitUntil((async () => {
    let value;
    try {
      const message = event.data ?? {};
      if (message.type === "clear") { await clear(); value = { ok: true }; }
      else if (message.type === "slot") { event.waitUntil(slotAan(message.app).catch(() => { /* de volgende keer dat de app opent weer */ })); value = { ok: true }; }
      else if (message.type === "slot-vak") { if (!message.naam.startsWith(PRIVATE)) throw new Error("Onbekende handeling"); await slotToestel(message.app); value = await vakGeheim(message.naam); }
      else if (message.type === "configure") {
        const user = await session(), current = await config();
        if (current?.identity !== identity(user)) await clear(!current || zelfde(current, user)); // wachtende wijzigingen van een ander gooit werkBij weg
        const choices = message.choices ?? {};
        await table("meta", "put", { identity: identity(user), enabled: true, mail: !!choices.mail, calendar: !!choices.calendar, contacts: !!choices.contacts, notes: !!choices.notes, photos: !!choices.photos, work: !!choices.work, files: !!choices.files, queue: !!choices.queue }, "config");
        // Seed the account identity needed when reopening the shell offline.
        await rememberUser(user);
        value = { ok: true };
      } else if (message.type === "bewaar-bestand") { await bewaarBestand(message); value = { ok: true }; }
      else if (message.type === "sync") { await syncQueue(); value = { ok: true }; }
      else if (message.type === "push-aan") { await table("meta", "put", message.push, "push"); value = { ok: true }; }
      else if (message.type === "uitbreidingen") { await bewaarUitbreidingen(message.ids); value = { ok: true }; }
      else if (message.type === "keep-start") value = await keepStart(message.file);
      // Een boek op dit toestel bewaren: dan moet de app zelf ook zonder verbinding open kunnen.
      else if (message.type === "keep-app") { await keepStart({ id: 0, grootte: 0 }); value = { ok: true }; }
      else if (message.type === "keep-done") { await keepDone(message.file, message.identity); value = { ok: true }; }
      else if (message.type === "keep-drop") { await drop(message.id); value = { ok: true }; }
      else if (message.type === "keep-check") value = await keepCheck();
      else if (message.type === "kept") value = await kept();
            else if (message.type === "voorraad") { event.waitUntil(vul(message.mail)); value = { ok: true }; }
      else if (message.type === "status") { const c = await config(); value = { weg: cloudWeg, config: c, wacht: await wachtlijst(c), slot: await slotStand() }; }
      else if (message.type === "kies") { await kies(message.id, message.keuze); value = { ok: true }; }
      else throw new Error("Onbekende handeling");
      event.ports[0]?.postMessage({ value }); if (message.type !== "status") await notify();
    } catch (error) { event.ports[0]?.postMessage({ error: error.message }); }
  })());
});
