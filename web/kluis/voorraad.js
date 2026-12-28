/**
 * De kluis zonder internet. In de app houdt de telefoon een kopie bij van wat de server heeft: precies dezelfde versleutelde
 * gegevens, dus ook hier is zonder wachtwoord of herstelcode niets te lezen. Wat je zonder verbinding wijzigt, komt in een rij
 * en gaat later in dezelfde volgorde naar je cloud. Elk verzoek van de kluis mag herhaald worden, dus een antwoord dat onderweg
 * verloren ging kan geen kwaad. In een gewone browser blijft er niets achter: daar gaat alles rechtstreeks naar de cloud.
 */
import { api as net, inApp } from "./brug.js";

/** Tot zoveel delen (van 2 MB) per bestand en in totaal blijft de inhoud op de telefoon staan. */
const MAX_DELEN = 10, MAX_TOTAAL = 150;
const ITEM = /^\/api\/kluis\/items\/([0-9a-f-]{36})(?:\/(delen\/(\d+)|terugzetten))?$/;

let basis = null;
const open = () => (basis ??= new Promise((goed, fout) => {
  const r = indexedDB.open("kluis", 1);
  r.onupgradeneeded = () => { for (const s of ["stand", "koppen", "delen"]) r.result.createObjectStore(s); r.result.createObjectStore("wacht", { autoIncrement: true }); };
  r.onsuccess = () => goed(r.result); r.onerror = () => fout(r.error);
}));
/** Eén handeling op één tabel; geeft de uitkomst als alles echt is opgeslagen. */
async function doe(tabel, soort, handeling) {
  const db = await open();
  return new Promise((goed, fout) => {
    const t = db.transaction(tabel, soort), r = handeling(t.objectStore(tabel));
    t.oncomplete = () => goed(r?.result); t.onerror = t.onabort = () => fout(t.error ?? new Error("Bewaren op deze telefoon lukte niet"));
  });
}
const pak = (tabel, k) => doe(tabel, "readonly", (s) => s.get(k));
const zet = (tabel, k, v) => doe(tabel, "readwrite", (s) => s.put(v, k));
const haalWeg = (tabel, k) => doe(tabel, "readwrite", (s) => s.delete(k));
const vanItem = (id) => IDBKeyRange.bound(`${id}/`, `${id}/~`);
const rij = async () => { const db = await open(), t = db.transaction("wacht"), s = t.objectStore("wacht"), k = s.getAllKeys(), v = s.getAll(); await new Promise((g, f) => { t.oncomplete = g; t.onerror = () => f(t.error); }); return k.result.map((nr, n) => ({ ...v.result[n], nr })); };

const geenNet = (err) => !err.status || err.status >= 502;
const kort = (belofte, ms) => Promise.race([belofte, new Promise((_, nee) => setTimeout(() => nee(Object.assign(new Error("Geen verbinding met je cloud."), { status: 0 })), ms))]);
/** Weet de telefoon zelf dat er geen internet is, dan hoeven we niet te wachten. */
const vraag = (method, path, body, ms, pogingen) => (navigator.onLine === false ? Promise.reject(Object.assign(new Error("Geen verbinding met je cloud."), { status: 0 })) : kort(net(method, path, body, pogingen), ms));

/** aantal = wijzigingen die nog naar de cloud moeten; los = werkt nu met de kopie; fout = waarom versturen niet lukt. */
export const stand = { aantal: 0, los: false, fout: "" };
let gewijzigd = 0, bezig = null;
const tel = async () => { stand.aantal = await doe("wacht", "readonly", (s) => s.count()); };

async function leeg() { for (const t of ["stand", "koppen", "delen", "wacht"]) await doe(t, "readwrite", (s) => s.clear()); stand.aantal = 0; }

async function slot() {
  const oud = await pak("stand", "slot"); await tel();
  try {
    const nu = await vraag("GET", "/api/kluis", undefined, oud ? 6000 : 60_000, oud ? 1 : 5);
    // Een andere kluis (ander account, andere cloud, of opnieuw begonnen): de oude kopie hoort hier niet meer.
    if (!nu.bestaat || (oud && oud.id !== nu.id)) await leeg();
    if (nu.bestaat) await zet("stand", "slot", nu);
    stand.los = false; return nu;
  } catch (err) { if (!oud || !geenNet(err)) throw err; stand.los = true; return oud; }
}

const kopie = async () => (await doe("koppen", "readonly", (s) => s.getAll())).filter((i) => i.klaar);
/** Rechtstreeks van de cloud, alle bladzijden. */
export async function vanCloud() {
  const items = []; let na = "", dagen = 30;
  do { const r = await vraag("GET", "/api/kluis/items" + (na ? `?na=${na}` : ""), undefined, 20_000, inApp ? 1 : 5); items.push(...r.items); dagen = r.bewaarDagen; na = r.verder; } while (na);
  return { items, bewaarDagen: dagen };
}
/** Alles wat in de kluis zit. `lossen` beslist wat er gebeurt als iets hier én ergens anders is gewijzigd. */
export async function alles(lossen) {
  if (!inApp) { const items = []; let na = "", bewaarDagen = 30; do { const r = await net("GET", "/api/kluis/items" + (na ? `?na=${na}` : "")); items.push(...r.items); bewaarDagen = r.bewaarDagen; na = r.verder; } while (na); return { items, bewaarDagen }; }
  await verstuur(lossen);
  const dagen = (await pak("stand", "dagen")) ?? 30, gevuld = await pak("stand", "gevuld");
  if (stand.aantal) return { items: await kopie(), bewaarDagen: dagen };
  try {
    for (;;) {
      const toen = gewijzigd, r = await vanCloud(); if (toen !== gewijzigd) continue;
      const db = await open(), t = db.transaction("koppen", "readwrite"), s = t.objectStore("koppen"); s.clear(); for (const i of r.items) s.put({ ...i, klaar: true }, i.id);
      await new Promise((g, f) => { t.oncomplete = g; t.onerror = () => f(t.error); });
      await zet("stand", "dagen", r.bewaarDagen); await zet("stand", "gevuld", true); stand.los = false;
      const er = new Set(r.items.map((i) => i.id));
      for (const id of new Set((await doe("delen", "readonly", (x) => x.getAllKeys())).map((k) => k.slice(0, 36)))) if (!er.has(id)) await haalWeg("delen", vanItem(id));
      return r;
    }
  } catch (err) { if (!geenNet(err) || !gevuld) throw err; stand.los = true; return { items: await kopie(), bewaarDagen: dagen }; }
}

/** Wat een wijziging doet met de kopie op de telefoon. Geeft wat de server ook zou antwoorden. */
async function pasToe(method, path, body) {
  const [, id, wat, n] = ITEM.exec(path), i = await pak("koppen", id); gewijzigd++;
  if (n !== undefined) {
    if (i && i.delen <= MAX_DELEN || stand.los) await zet("delen", `${id}/${n}`, body);
    if (i && Number(n) === i.delen - 1) await zet("koppen", id, { ...i, klaar: true });
    return { id };
  }
  if (method === "PUT") { const nu = { id, versie: body.versie, kop: body.kop, delen: body.delen, weg: null, klaar: i?.klaar || !body.delen }; await zet("koppen", id, nu); return nu; }
  if (wat) { if (i) await zet("koppen", id, { ...i, weg: null }); return { ...i, weg: null }; }
  if (!i || i.weg || !i.klaar) { await haalWeg("koppen", id); await haalWeg("delen", vanItem(id)); return { ok: true, prullenbak: false }; }
  await zet("koppen", id, { ...i, weg: Date.now() }); return { ok: true, prullenbak: true };
}

/** Zelfde als api in brug.js, maar in de app ook zonder verbinding. */
export async function api(method, path, body, signal) {
  if (!inApp) return net(method, path, body, undefined, signal);
  if (method === "GET" && path === "/api/kluis") return slot();
  const m = ITEM.exec(path); if (!m) return net(method, path, body);
  const [, id, , n] = m;
  if (method === "GET") {
    const hier = await pak("delen", `${id}/${n}`); if (hier) return hier;
    let data; try { data = await vraag(method, path, undefined, 60_000, 3); } catch (err) { throw geenNet(err) ? Object.assign(new Error("Dit bestand staat niet op deze telefoon. Open het als je weer internet hebt."), { status: 0 }) : err; }
    const i = await pak("koppen", id);
    if (i && i.delen <= MAX_DELEN && await doe("delen", "readonly", (s) => s.count()) < MAX_TOTAAL) await zet("delen", `${id}/${n}`, data).catch(() => {});
    return data;
  }
  if (!stand.aantal && !stand.los && !bezig) try {
    const r = await vraag(method, path, body, n === undefined ? 15_000 : 60_000, 2);
    await pasToe(method, path, body); return r;
  } catch (err) { if (!geenNet(err)) throw err; }
  // In de rij. Van de eerste wijziging bewaren we ook hoe het was: daarmee zijn twee wijzigingen later samen te voegen.
  const eerder = (await rij()).some((w) => w.id === id), was = eerder ? null : await pak("koppen", id) ?? null;
  stand.los = true;
  const r = await pasToe(method, path, body);
  await doe("wacht", "readwrite", (s) => s.add({ method, path, body, id, was })); await tel();
  return r;
}

/** Hooguit zoveel items en tekens per keer; de server neemt er 200 en 4 MB aan (src/kluis/routes.ts). */
const PER_KEER = 100, MAX_KEER = 2_500_000;
/**
 * Veel koppen tegelijk schrijven of weggooien. `items` = [{ id, kop, versie, delen }], of met weg = true [{ id }]. Geeft per item { id, fout? }. Is er geen
 * verbinding, of kent de server het nog niet, dan gaat het één voor één (en dus in de rij). `voortgang(klaar)` na elke stap.
 */
export async function apiVeel(items, { weg = false, voortgang = () => {}, doorgaan = () => true } = {}) {
  const uit = []; let samen = true;
  for (let n = 0; n < items.length && doorgaan();) {
    const stuk = []; for (let maat = 0; n + stuk.length < items.length && stuk.length < PER_KEER; ) { const i = items[n + stuk.length]; maat += i.kop?.length ?? 0; if (stuk.length && maat > MAX_KEER) break; stuk.push(i); }
    if (samen && !(inApp && (stand.aantal || stand.los || bezig))) try {
      const r = weg ? await vraagVeel("POST", "/api/kluis/items/weg", { ids: stuk.map((i) => i.id) }) : await vraagVeel("PUT", "/api/kluis/items", { items: stuk });
      const af = weg ? stuk.map(({ id }) => ({ id })) : r.items; if (inApp) for (const [x, i] of stuk.entries()) if (!af[x].fout) await pasToe(weg ? "DELETE" : "PUT", `/api/kluis/items/${i.id}`, i);
      uit.push(...af); n += stuk.length; voortgang(n); continue;
    } catch (err) { if (err.status === 404) samen = false; else if (!(inApp && geenNet(err))) throw err; }
    for (const i of stuk) {
      if (!doorgaan()) break;
      try { await api(weg ? "DELETE" : "PUT", `/api/kluis/items/${i.id}`, weg ? undefined : { kop: i.kop, versie: i.versie, delen: i.delen }); uit.push({ id: i.id }); } catch (err) { if (![404, 409].includes(err.status)) throw err; uit.push({ id: i.id, fout: err.status, error: err.message }); }
      voortgang(uit.length);
    }
    n += stuk.length;
  }
  return uit;
}
const vraagVeel = (method, path, body) => (inApp ? vraag(method, path, body, 60_000, 2) : net(method, path, body));

/** De rij versturen. Stopt zodra de verbinding wegvalt; wat verstuurd is, is uit de rij. Geeft true als alles weg is. */
export function verstuur(lossen = null) {
  if (!inApp) return Promise.resolve(true);
  return (bezig ??= (async () => {
    try {
      await tel(); stand.fout = "";
      while (stand.aantal) {
        const lijst = await rij(), w = lijst[0];
        try { await vraag(w.method, w.path, w.body, 60_000, 1); await haalWeg("wacht", w.nr); }
        catch (err) {
          if (geenNet(err) || [401, 429].includes(err.status)) { stand.los = true; return false; }
          if (![404, 409].includes(err.status)) { stand.fout = err.message; return false; } // bijvoorbeeld: geen ruimte meer
          const kop = w.method === "PUT" && !w.path.includes("/delen/");
          if (kop) {
            if (!lossen) return false;
            try { await lossen({ id: w.id, was: lijst.find((x) => x.id === w.id && x.was)?.was ?? null, nu: await pak("koppen", w.id) }); } catch (e) { if (!geenNet(e)) stand.fout = e.message; return false; }
          }
          for (const x of lijst) if (x.nr === w.nr || (kop && x.id === w.id)) await haalWeg("wacht", x.nr);
        }
        await tel();
      }
      stand.los = false; return true;
    } finally { bezig = null; }
  })());
}

/** Op wifi alvast de inhoud van kleinere bestanden ophalen, zodat ze er ook zonder internet zijn. */
export async function vulAan(items, doorgaan) {
  if (!inApp || navigator.connection?.type === "cellular") return;
  const er = new Set(await doe("delen", "readonly", (s) => s.getAllKeys())); let aantal = er.size;
  for (const i of [...items].filter((x) => x.delen && x.delen <= MAX_DELEN && !x.weg).sort((a, b) => a.delen - b.delen)) for (let n = 0; n < i.delen; n++) {
    if (er.has(`${i.id}/${n}`)) continue;
    if (aantal >= MAX_TOTAAL || stand.los || !doorgaan()) return;
    try { await api("GET", `/api/kluis/items/${i.id}/delen/${n}`); aantal++; } catch { return; }
  }
}
