/* Offline data is explicit, account-scoped, bounded, and cleared on sign-out or session invalidation. */
// Welke bestanden de app zonder verbinding nodig heeft (SHELL) en de naam van die verzameling (PUBLIC) zet de server
// hierboven, uit de bestanden zelf (src/webschil.ts). Niet met de hand bijhouden.
const { naam: PUBLIC, bestanden: SHELL, heel: HEEL, uitbreidingen: UITBREIDINGEN } = self.EIGEN_SCHIL;
const PRIVATE = "eigen-private-", MAX_ENTRIES = 1500, MAX_BYTES = 300 * 1024 ** 2, MAX_ANTWOORD = 8 * 1024 ** 2, MAX_AGE = 7 * 24 * 3600_000; // zo lang blijft de app zonder verbinding te lezen (keuze van Rene)
// Bestanden die je zelf offline bewaart: leesbaar tot 30 dagen na het laatste contact met je cloud (dat is de leeftijd van /api/me).
const KEEP_BYTES = 1024 ** 3, KEEP_AGE = 30 * 24 * 3600_000, PDF = ["/pdf/aanvulling.js", "/pdf/worker.js", "/pdf/pdf.min.mjs", "/pdf/pdf.worker.min.mjs"];
// Hoe lang we op je cloud wachten als er iets op dit toestel staat: daarna laten we dat zien. Weten we al dat hij weg is, dan korter.
// De app zelf wacht maar heel even (VLOT) als hij hier heel staat: op een trage verbinding opent hij dan toch meteen.
const GEDULD = 8000, KORT = 2000, SCHERM = 4000, VLOT = 1000, wacht = (ms) => new Promise((r) => setTimeout(r, ms));
/** 502, 503, 504 en verder: de cloud zelf is er niet (de webserver ervoor antwoordt), of kan er nu niet bij. */
const storing = (r) => r.status >= 502, vanCloud = (r) => !!r.headers.get("content-type")?.includes("json");
let cacheWork = Promise.resolve(), cloudWeg = false, schermTot = 0, vullen, bewaardTeller = 0;
async function zetWeg(aan) { if (!aan) schermTot = 0; if (cloudWeg !== aan) { cloudWeg = aan; await notify(); } }
let database;
/** De tabel op dit toestel. De app kan alles van deze cloud wissen terwijl deze worker nog loopt (Clouds.koppelLos): dan opnieuw openen, en ook in het geheugen niets houden. */
const opslag = () => (database ??= new Promise((resolve, reject) => {
  const open = indexedDB.open("eigen-offline-v1", 1);
  open.onupgradeneeded = () => { open.result.createObjectStore("meta"); open.result.createObjectStore("queue", { keyPath: "id" }); };
  open.onsuccess = () => { const deze = database; open.result.onclose = () => { if (database === deze) opslagWeg(); }; resolve(open.result); };
  open.onerror = () => { database = undefined; reject(open.error); };
}));
function opslagWeg() { database = undefined; slotVergeten(); vergeetZoeklijst(); }
/** De wachtrij en de namen van je offline bestanden gaan op slot de tabel in en komen er open uit (sw-slot.js). */
async function table(store, method, value, key) {
  if (method === "put" && metSlot(store, key)) value = await rijDicht(store, value);
  const uit = await rauw(store, method, value, key), open = metSlot(store, value);
  return !open ? uit : method === "getAll" ? (await Promise.all(uit.map((r) => rijOpen(store, r)))).filter(Boolean) : method === "get" ? rijOpen(store, uit) : uit;
}
async function rauw(store, method, value, key) {
  const begin = async () => (await opslag()).transaction(store, ["get", "getAll"].includes(method) ? "readonly" : "readwrite");
  const tx = await begin().catch((e) => { if (e.name !== "InvalidStateError") throw e; opslagWeg(); return begin(); });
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
  if (await table("meta", "get", "signedOut")) { await clear(); throw new Error("Je bent uitgelogd. Er is niets op dit apparaat bewaard."); }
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
    const p = url.searchParams, q = plat(p.get("q")).trim();
    if (!files.length || p.has("prullenbak") || p.has("mappen")) return null;
    const hits = files.filter((f) => plat(f.naam).includes(q)).sort((a, b) => a.naam.localeCompare(b.naam, "nl")), from = Number(p.get("vanaf") ?? 0);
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
/**
 * De cloud zegt dat je hier niet meer bent ingelogd. Sloot iemand dit toestel af (src/toestellen), dan gaat alles weg, ook wat nog wachtte; anders blijft
 * dat staan tot je weer inlogt. In de app staat ook buiten de browser nog iets: daar meldt de telefoon zelf dat alles gewist is.
 */
async function nietIn(response) {
  const dicht = (await response.clone().json().catch(() => null))?.afgesloten;
  if (dicht) { await pushUit(); await table("meta", "put", dicht, "afgesloten"); } await clear(!dicht); await notify();
  if (dicht && (await table("meta", "get", "toestel")) !== "app") await fetch("/api/toestel/gewist", { method: "POST", credentials: "same-origin" }).catch(() => {});
  return !!dicht;
}
/** Was er geen pagina open toen dit toestel dichtging, of laadde die net opnieuw: dan hoort de volgende het van hier (web/shared/afgesloten.js). */
const metBriefje = async (response) => { const dicht = await table("meta", "get", "afgesloten"); return dicht ? json({ error: "Niet ingelogd", afgesloten: dicht }, 401) : response; };
async function session(c) {
  const response = await fetch("/api/me", { cache: "no-store", credentials: "same-origin" });
  if (response.status === 401) { await nietIn(response); throw new Error("Log opnieuw in. Lokale gegevens zijn gewist."); }
  if (!response.ok) throw new Error("Je cloud is nog niet bereikbaar.");
  const user = (await response.json()).user;
  if (c && c.identity !== identity(user)) { await clear(zelfde(c, user)); throw new Error("De sessie is veranderd. Lokale gegevens zijn gewist."); }
  return user;
}
function allowed(path, c) {
  if (!c?.enabled) return false;
  if (/^\/api\/(me|postvakken|omgevingen|zoeken\/wijzer|watnieuw|achterfoto\/(?:pc|tel))$/.test(path)) return true; // nodig om de app te openen (ook je eigen foto erachter), en om er iets in te vinden
  if (c.mail && /^\/api\/mail\/(folders|drafts|outbox|messages(?:\/\d+)?)$/.test(path)) return true;
  if (c.calendar && /^\/api\/(calendars|events(?:\/\d+)?)$/.test(path)) return true;
  if (c.contacts && /^\/api\/(contacts|adresboeken)$/.test(path)) return true;
  if (c.notes && /^\/api\/(notities(?:\/\d+)?|taken(?:\/(?:\d+|lijsten))?)$/.test(path)) return true;
  if (c.work && /^\/api\/(klanten(?:\/[0-9a-f-]{36})?|uren(?:\/(?:klok|inzicht|voorstellen))?|ritten|facturen|inkoop)$/.test(path)) return true;
  if (c.chat && /^\/api\/chat(?:\/\d+|\/bijlage\/\d+\/klein)?$/.test(path)) return true;
  if (c.wiki && /^\/api\/wiki(?:\/(?:ruimtes|paginas)\/\d+|\/bijlage\/\d+\/klein)?$/.test(path)) return true;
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
/** Bewaren, als het niet te groot is. Geeft terug of dat lukte. `op`: van wanneer dit antwoord telt. */
async function remember(request, response, c, op = Date.now()) {
  if (Number(response.headers.get("content-length") ?? 0) > MAX_ANTWOORD) return false;
  const bytes = await limitedBody(response.body, MAX_ANTWOORD); if (!bytes) return false;
  cacheWork = cacheWork.catch(() => {}).then(async () => {
    if ((await config())?.identity !== c.identity) return;
    const cache = await kast(c), headers = new Headers(response.headers);
    headers.set("X-Eigen-Cached-At", String(op)); headers.set("Content-Length", String(bytes.length));
    await cache.delete(request); await cache.put(request, new Response(bytes, { headers, status: response.status }));
    if (++bewaardTeller % 50 !== 1) return; // opruimen hoeft niet bij elk antwoord
    const keys = (await cache.keys()).filter((key) => new URL(key.url).pathname !== "/api/me"); let total = 0;
    for (const key of keys) total += Number(key.headers.get("content-length") ?? 0);
    while (keys.length > MAX_ENTRIES || total > MAX_BYTES) { const oldest = keys.shift(); total -= Number(oldest.headers.get("content-length") ?? 0); await cache.delete(oldest); }
  });
  await cacheWork; return true;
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
    if (response.status === 401 && path.startsWith("/api/")) { await nietIn(response); return metBriefje(response); }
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
    if (!oud) return null; event.waitUntil(zetWeg(true)); const r = await gelezen(request, oud, c); if (!vanCloud(r)) return r;
    const headers = new Headers(r.headers); headers.set("X-Eigen-Bewaard", "1"); return new Response(r.body, { status: r.status, headers }); // de app haalt het straks nog eens op (verversen.js)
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
/** Hoe een lijst gesorteerd is: staat hij hier helemaal, dan zetten we hem zelf in een andere volgorde. */
const ANDERS = ["sorteer", "tussen"], VOLGORDEN = { "/api/bestanden": (p) => bestandVolgorde(p), "/api/taken": (p, items) => taakVolgorde(p, items), "/api/notities": (p) => notitieVolgorde(p) };
/** Wat je bij Taken kunt vragen en we hier zelf uitzoeken. */
const FILTERS = ["van", "tot", "lijst", "zonder"];
/** Per lijst: welke filters we hier zelf kunnen toepassen. Staat er een ander filter in de vraag, dan moet dat in de bewaarde vraag hetzelfde zijn. */
const ZELF = { "/api/events": ["from", "to"], "/api/taken": ["aantal", "vanaf", ...FILTERS, "omgeving", ...ANDERS], "/api/notities": ["aantal", "vanaf", "omgeving", ...ANDERS], "/api/mail/messages": ["limit", "omgeving"], "/api/uren": ["van", "tot", "aantal"], "/api/uren/voorstellen": ["van", "tot"], "/api/facturen": ["vandaag"], "/api/bestanden": ["aantal", "vanaf", "omgeving", ...ANDERS], "/api/photos": ["limit", "omgeving"] };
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
/** Een mail hoort waar zijn postvak hoort, tenzij het gesprek zelf ergens anders staat (src/omgevingen/gesprek.ts). */
const mailHoort = (hoort, m) => (m?.omgeving ? hoort("gesprek", 0, m) : hoort("postvak", m?.postvak));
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
  if (vraag.pathname === "/api/mail/messages") return getal(a, "limit", 50) >= getal(v, "limit", 50) ? data.filter((m) => mailHoort(hoort, m)).slice(0, getal(v, "limit", 50)) : null;
  if (vraag.pathname === "/api/photos") return getal(a, "limit", 100) >= getal(v, "limit", 100) ? data.filter((f) => !v.has("omgeving") || hoort("foto", f.id, f)).slice(0, getal(v, "limit", 100)) : null;
  if (vraag.pathname === "/api/facturen") return data;
  if (vraag.pathname.startsWith("/api/uren")) {
    if ((a.get("van") ?? "0") > (v.get("van") ?? "0") || (a.get("tot") ?? "9") < (v.get("tot") ?? "9") || data.totaal > data.items.length) return null;
    const items = data.items.filter((u) => (!v.has("van") || u.dag >= v.get("van")) && (!v.has("tot") || u.dag <= v.get("tot")));
    return { ...data, ...(vraag.pathname === "/api/uren" ? urenSom(items) : {}), items: items.slice(0, getal(v, "aantal", 200)) };
  }
  // Taken en notities per bladzijde: alleen uit een lijst die vooraan begint en zelf geen filter heeft.
  if (getal(a, "vanaf", 0) || FILTERS.some((k) => a.has(k))) return null;
  const compleet = data.items.length >= data.totaal, vanaf = getal(v, "vanaf", 0), aantal = getal(v, "aantal", 100), lijst = v.get("lijst");
  const filter = FILTERS.some((k) => v.has(k)) || v.has("omgeving") && !a.has("omgeving");
  const anders = VOLGORDEN[vraag.pathname] && !v.has("prullenbak") && ANDERS.some((k) => v.get(k) !== a.get(k));
  if (!compleet && (filter || anders || vanaf + aantal > data.items.length)) return null;
  const items = data.items.filter((t) => (!v.has("van") || t.datum && t.datum >= v.get("van")) && (!v.has("tot") || t.datum && t.datum <= v.get("tot")) && (!v.has("zonder") || !t.datum) && (!lijst || String(t.lijst ?? "geen") === lijst) && (vraag.pathname === "/api/taken" ? hoort("takenlijst", t.lijst) : !v.has("omgeving") || hoort(PER_RIJ[vraag.pathname], t.id, t)));
  if (anders) items.sort(VOLGORDEN[vraag.pathname](v, items));
  return { ...data, totaal: filter ? items.length : data.totaal, items: items.slice(vanaf, vanaf + aantal) };
}
/** Is de verzameling precies wat de server bedoelde? Alleen dan openen we de app van dit toestel (`zelfdeSchil`). Bij twijfel blijft alles zoals het was: van je cloud. */
const KLOPT = "/schil-klopt";
async function schilHeel(c) {
  const delen = []; for (const f of SHELL.slice(1)) { const r = await c.match(f, { ignoreVary: true }); if (!r) return; delen.push(await r.blob()); }
  const som = new Uint8Array(await crypto.subtle.digest("SHA-256", await new Blob(delen).arrayBuffer()));
  if (Array.from(som, (x) => x.toString(16).padStart(2, "0")).join("") === HEEL) await c.put(KLOPT, new Response(""));
}
/** Je cloud heeft dezelfde versie als dit toestel (bleek bij het openen van de pagina): de rest hoeft dan niet over de lijn. */
let zelfdeSchil = false;
/** De app zelf: het nieuwste van je cloud, en anders (geen verbinding, een storing, of te traag) wat er op dit toestel staat. */
async function scherm(request) {
  const oud = async () => (await caches.open(PUBLIC)).match(request, { ignoreVary: true, ignoreSearch: request.mode === "navigate" });
  // Net bleek je cloud weg: dan ook de rest van de app van dit toestel, zodat alles bij elkaar hoort en het openen niet telkens wacht.
  if (Date.now() < schermTot || zelfdeSchil && request.mode !== "navigate") { const r = await oud(); if (r) return r; }
  const pagina = request.mode === "navigate", echt = fetch(request), heel = pagina && !!await (await caches.open(PUBLIC)).match(KLOPT); let mis;
  try {
    const r = pagina ? await Promise.race([echt, wacht(heel ? VLOT : SCHERM)]) : await echt;
    if (r && r.status < 500) { if (pagina) zelfdeSchil = r.ok && r.headers.get("X-Eigen-Schil") === PUBLIC && heel; return r; }
    mis = r;
  } catch { mis = Response.error(); }
  const r = await oud(); if (!r) return mis ?? echt;
  echt.catch(() => {}); schermTot = Date.now() + 15_000; return r;
}
/** Wat hier staat is in één taal. Kiest iemand een andere, dan wachten we bij het openen weer gewoon op de cloud, tot die taal er ook staat. */
async function andereTaal(request) { await (await caches.open(PUBLIC)).delete(KLOPT); return fetch(request); }
/** De kaart bij je foto's: na de eerste keer staat hij op dit toestel, tot er een nieuwe versie van de app is. */
async function kaart(request, event) {
  const c = await caches.open(PUBLIC), al = await c.match(request); if (al) return al;
  const r = await fetch(request); if (r.ok) event.waitUntil(c.put(request, r.clone()).catch(() => {})); return r;
}
/**
 * De gekozen stijl (features/stijlen.js): eenmaal binnen blijft hij op dit toestel, ook na een nieuwe versie van de app. Het adres verandert mee met de
 * inhoud, dus wat er staat klopt altijd. Alleen de stijl die je gebruikt; de plaatjes van de andere niet.
 */
async function stijl(request, event) {
  const c = await caches.open("eigen-stijl"), pad = new URL(request.url).pathname, al = await c.match(pad); if (al) return al;
  const r = await fetch(request); if (!r.ok || !/immutable/.test(r.headers.get("Cache-Control") ?? "")) return r;
  const kopie = r.clone(), map = pad.slice(0, pad.lastIndexOf("/") + 1);
  event.waitUntil((async () => { if (pad.endsWith("/stijl.css")) for (const k of await c.keys()) if (!new URL(k.url).pathname.startsWith(map)) await c.delete(k); await c.put(pad, kopie); })().catch(() => {}));
  return r;
}
/** De foto achter de app blijft op het toestel, ook zonder verbinding. Hij is van iedereen en verandert nooit onder dezelfde naam; de laatste paar volstaan (features/achterfoto.js). */
async function achterfoto(request, event) {
  const c = await caches.open("eigen-achterfoto"), al = await c.match(request.url); if (al) return al;
  const r = await fetch(request); if (r.ok) { const kopie = r.clone(); event.waitUntil((async () => { await c.put(request.url, kopie); for (const k of (await c.keys()).slice(0, -5)) await c.delete(k); })().catch(() => {})); }
  return r;
}
/** Je eigen foto achter de app (src/eigenfoto.ts) staat op slot bij de rest van wat je cloud antwoordde. Het nummer in het adres hoort bij deze ene foto, dus staat hij hier, dan hoeft hij niet nog eens over de lijn. */
async function eigenfoto(request, event) {
  const c = await config(), hier = c?.enabled && !await table("meta", "get", "signedOut") ? await (await kast(c)).match(request) : null; return hier ?? read(request, event);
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
    const response = await fetch(request); if (response.status === 401) await nietIn(response);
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
  if (r?.status === 401 && await nietIn(r)) { await toon("Dit apparaat is afgesloten", { tekst: "Wat hier van je cloud stond, is gewist.", link: "vandaag", tag: "inloggen" }); return; }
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
self.addEventListener("install", (event) => event.waitUntil(caches.open(PUBLIC).then(async (c) => { await c.addAll(SHELL); await huisstijlMee(c); await schilHeel(c).catch(() => {}); }).then(() => self.skipWaiting())));
self.addEventListener("activate", (event) => event.waitUntil((async () => { for (const name of await caches.keys()) if (name.startsWith("eigen-shell-") && name !== PUBLIC || name === PRIVATE + "podcasts" /* bestaat niet meer: de geluiden weg van dit toestel */) await caches.delete(name); await self.clients.claim(); })()));
self.addEventListener("fetch", (event) => {
  const request = event.request, url = new URL(request.url); if (url.origin !== self.location.origin) return;
  if (/^\/api\/(lijn$|samen\/|webtaken\/venster\/)/.test(url.pathname)) return; // de open lijn, samen typen en het venster van een webtaak: niets om te bewaren of klaar te zetten
  if (request.method === "GET" && /^\/api\/achterfoto\/(pc|tel)$/.test(url.pathname)) event.respondWith(eigenfoto(request, event));
  else if (request.method === "GET" && url.pathname.startsWith("/api/")) event.respondWith(read(request, event));
  else if (url.pathname.endsWith("/upload")) return; // grote bestanden rechtstreeks: hier zou het hele bestand in het geheugen komen
  else if (request.method !== "GET" && url.pathname.startsWith("/api/")) event.respondWith(write(request));
  else if (request.method === "GET" && url.pathname.startsWith("/kaart/")) event.respondWith(kaart(request, event));
  else if (request.method === "GET" && /^\/stijlen\/.+\.(css|woff2|svg)$/.test(url.pathname)) event.respondWith(stijl(request, event));
  else if (request.method === "GET" && /^\/beelden\/achterfotos\/[a-z]+(-tel)?\.webp$/.test(url.pathname)) event.respondWith(achterfoto(request, event));
  else if (request.method === "GET" && url.pathname.startsWith("/taal/kies/")) event.respondWith(andereTaal(request));
  else if (request.method === "GET" && /^\/huisstijl(\.css|\.json|\/logo)$/.test(url.pathname)) event.respondWith(huisstijl(request, event));
  else if (request.method === "GET" && (SHELL.includes(url.pathname) || /^\/(fonts|uitbreidingen)\//.test(url.pathname) || PDF.includes(url.pathname) || url.pathname === "/pdf/pdf-lib.min.mjs")) event.respondWith(scherm(request));
});
self.addEventListener("sync", (event) => { if (event.tag === "eigen-edits") event.waitUntil(syncQueue()); });
self.addEventListener("message", (event) => {
  event.waitUntil((async () => {
    let value;
    try {
      const message = event.data ?? {};
      if (message.type === "clear") { await table("meta", "put", null, "afgesloten"); await clear(); value = { ok: true }; }
      else if (message.type === "slot") { event.waitUntil(slotAan(message.app).catch(() => { /* de volgende keer dat de app opent weer */ })); value = { ok: true }; }
      else if (message.type === "slot-vak") { if (!message.naam.startsWith(PRIVATE)) throw new Error("Onbekende handeling"); await slotToestel(message.app); value = await vakGeheim(message.naam); }
      else if (message.type === "configure") {
        const user = await session(), current = await config();
        if (current?.identity !== identity(user)) await clear(!current || zelfde(current, user)); // wachtende wijzigingen van een ander gooit werkBij weg
        const choices = message.choices ?? {};
        await table("meta", "put", { identity: identity(user), enabled: true, mail: !!choices.mail, calendar: !!choices.calendar, contacts: !!choices.contacts, notes: !!choices.notes, photos: !!choices.photos, work: !!choices.work, files: !!choices.files, chat: !!choices.chat, wiki: !!choices.wiki, queue: !!choices.queue }, "config");
        // Seed the account identity needed when reopening the shell offline.
        await rememberUser(user);
        value = { ok: true };
      } else if (message.type === "bewaar-bestand") { await bewaarBestand(message); value = { ok: true }; }
      else if (message.type === "sync") { await syncQueue(); value = { ok: true }; }
      else if (message.type === "push-aan") { await table("meta", "put", message.push, "push"); value = { ok: true }; }
      else if (message.type === "uitbreidingen") { await bewaarUitbreidingen(message.ids); value = { ok: true }; }
      else if (message.type === "app-dicht") { await appDicht(message.apps); value = { ok: true }; }
      else if (message.type === "keep-start") value = await keepStart(message.file);
      // Een boek op dit toestel bewaren: dan moet de app zelf ook zonder verbinding open kunnen.
      else if (message.type === "keep-app") { await keepStart({ id: 0, grootte: 0 }); value = { ok: true }; }
      else if (message.type === "keep-done") { await keepDone(message.file, message.identity); value = { ok: true }; }
      else if (message.type === "keep-drop") { await drop(message.id); value = { ok: true }; }
      else if (message.type === "keep-check") value = await keepCheck();
      else if (message.type === "kept") value = await kept();
      else if (message.type === "voorraad") { event.waitUntil(vul(message.mail)); value = { ok: true }; }
      else if (message.type === "status") { const c = await config(); value = { weg: cloudWeg, config: c, wacht: await wachtlijst(c), slot: await slotStand(), voorraad: await voorraadStand() }; }
      else if (message.type === "kies") { await kies(message.id, message.keuze); value = { ok: true }; }
      else throw new Error("Onbekende handeling");
      event.ports[0]?.postMessage({ value }); if (message.type !== "status") await notify();
    } catch (error) { event.ports[0]?.postMessage({ error: error.message }); }
  })());
});
