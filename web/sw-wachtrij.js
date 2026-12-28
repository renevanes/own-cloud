/*
 * Wijzigen zonder verbinding. De server plakt dit bestand achter sw.js (src/webschil.ts); het gebruikt table, json, config en fetch van daar.
 *
 * Elke wijziging is een regel in de wachtrij: { id, wie, soort, item, op, velden, basis, versies, url, status, created }.
 *   velden  = alleen wat jij veranderde, basis = hoe het was toen je begon. Zo zien we bij het bijwerken of iemand anders hetzelfde veld wijzigde.
 *   verstuurd = het verzoek zoals het (misschien) wegging. Of het aankwam vragen we na, zodat niets dubbel komt.
 * Wat je nog niet kon bijwerken ligt als een laag over wat je cloud of dit toestel laat zien: `bovenop`.
 * Eén keer uit een reeks (of alles vanaf een keer) is een nieuwe afspraak met `van`: { id, keer, deel, basis } van de reeks waar hij uit komt.
 * Bij de hele reeks staat in `reeks` de keer die je open had: je cloud schuift de andere keren evenveel op.
 * Iets nieuws heeft een tijdelijk nummer (kleiner dan nul, of "wacht-…"); `nummers` onthoudt welk nummer het in je cloud kreeg.
 * Een nieuwe takenlijst, agenda of adresboek (PLEK) gaat net zo. Wat je erin zet verwijst naar het tijdelijke nummer (WIJST) en gaat pas
 * weg als de lijst zelf in je cloud staat.
 */
const VELDEN = {
  lijsten: ["naam"], agendas: ["name", "color"], boeken: ["naam"],
  taken: ["titel", "notitie", "lijst", "datum", "herinnering", "herhaal", "voor", "stand"], notities: ["titel", "tekst", "vast"],
  events: ["title", "location", "description", "start", "end", "all_day", "rrule", "calendar_id", "reminder_min"], contacts: ["name", "email", "phone", "foto", "boek"], mail: ["folder", "is_read", "is_starred"],
  uren: ["klant", "project", "dag", "minuten", "tekst", "declarabel", "soort", "bron"],
  bestanden: ["naam", "map"], photos: ["is_favorite", "description", "taken_at"],
};
const LEEG = {
  lijsten: { open: 0, gedeeld: false, beheer: false, eigenaar: null, schrijven: true, deling: null, mensen: [] }, agendas: { color: "#10b981", role: "owner", beheer: false, shared: false, ownerName: null, shareId: null },
  boeken: { aantal: 0, gedeeld: false, eigenaar: null, schrijven: true, deling: null },
  taken: { notitie: "", lijst: null, datum: null, herinnering: null, herhaal: "", klaar: null }, notities: { titel: "", tekst: "", vast: false, weg: null, eigenaar: null, gedeeld: false, schrijven: true, deling: null, herhaal: null },
  events: { location: null, description: null, all_day: 0, rrule: null, reminder_min: null }, contacts: { email: "", phone: "", details: { emails: [], phones: [], adressen: [], verjaardag: "", bedrijf: "", notitie: "", groepen: [] } },
  uren: { klant: null, project: null, tekst: "", declarabel: false, soort: "werk", tarief: null, bedrag: 0, afspraak: null, gefactureerd: null, factuur: null },
  bestanden: { map: null, isMap: true, grootte: 0, weg: null, soort: null, gedeeld: false },
};
const PADEN = { lijsten: "/api/taken/lijsten", agendas: "/api/calendars", boeken: "/api/adresboeken", taken: "/api/taken", notities: "/api/notities", events: "/api/events", contacts: "/api/contacts", mail: "/api/mail/messages", uren: "/api/uren", bestanden: "/api/bestanden", photos: "/api/photos" }, NAAM = { lijsten: "naam", agendas: "name", boeken: "naam", taken: "titel", notities: "titel", events: "title", contacts: "name", uren: "tekst", bestanden: "naam", photos: "filename" };
/** Waar iets in kan staan, en hoe zoiets bij je omgevingen heet. */
const PLEK = { lijsten: "takenlijst", agendas: "agenda", boeken: "adresboek" };
/** Het veld dat zegt waar iets in staat, en wat voor plek dat is. */
const WIJST = { taken: ["lijst", "lijsten"], events: ["calendar_id", "agendas"], contacts: ["boek", "boeken"], bestanden: ["map", "bestanden"] };
const MAX_BESTAND = 200 * 1024 ** 2, MAX_BESTANDEN = 1024 ** 3; // wat je zonder verbinding toevoegt: per bestand, en samen
const MAX_WACHT = 500, MAX_POST = 40 * 1024 ** 2;

// ───────── Kleine hulpjes ─────────
const vlak = (v) => (v === undefined || v === null || v === "" || v === false ? null : v === true ? 1 : v);
const kern = (v) => (v && typeof v === "object" ? (Array.isArray(v) ? v.map(kern) : Object.fromEntries(Object.keys(v).sort().map((k) => [k, kern(v[k])]).filter(([, x]) => x !== null))) : vlak(v));
const gelijk = (a, b) => JSON.stringify(kern(a)) === JSON.stringify(kern(b));
/** Een veld van een onderdeel. Bij een contact tellen de losse gegevens (details.bedrijf) apart, bij een taak telt wie hem doet als nummer. */
const bijVeld = (k) => ["details", k].join(".");
const lees = (o, k) => (k.startsWith("details.") ? o?.details?.[k.slice(8)] : k === "voor" && o?.voor && typeof o.voor === "object" ? o.voor.id : o?.[k]);
function zet(o, velden) {
  const uit = { ...o };
  for (const [k, v] of Object.entries(velden)) {
    if (k.startsWith("details.")) uit.details = { ...uit.details, [k.slice(8)]: v };
    else if (k === "voor") uit.voor = v ? (uit.voor?.id === v ? uit.voor : { id: v, naam: "" }) : null;
    else if (k === "foto") uit.foto = !!v; else uit[k] = v;
  }
  return uit;
}
const uitBody = (soort, body) => ({
  ...Object.fromEntries(VELDEN[soort].filter((k) => body[k] !== undefined).map((k) => [k, k.startsWith("is_") || k === "all_day" ? Number(!!body[k]) : body[k]])),
  ...(soort === "contacts" ? Object.fromEntries(Object.entries(body.details ?? {}).map(([k, v]) => [bijVeld(k), v])) : {}),
});
const tijdelijk = (id) => /^(-\d+|wacht-.+)$/.test(String(id));
/** Waar deze wijziging in hoort, als dat nog niet in je cloud staat. */
const wachtOp = (r) => { const [veld, plek] = WIJST[r.soort] ?? [], id = veld && r.velden?.[veld]; return id && tijdelijk(id) ? `${plek}:${id}` : null; };
/** Contacten en uren hebben in je cloud geen gewoon nummer. */
const zonderNummer = (soort) => soort === "contacts" || soort === "uren";
const wieVan = (c) => c.identity.split(":").slice(0, 2).join(":");
/** Kort achter elkaar iets lezen en schrijven in de wachtrij: steeds één tegelijk, zodat niets elkaar overschrijft. */
let rijBeurt = Promise.resolve();
const opBeurt = (doe) => { const r = rijBeurt.then(doe); rijBeurt = r.catch(() => {}); return r; };
let laatste = 0; const nuNummer = () => (laatste = Math.max(Date.now(), laatste + 1));
const wachtend = async (c) => (c ? (await table("queue", "getAll")).filter((r) => r.soort && r.wie === wieVan(c)).sort((a, b) => a.created - b.created) : []);
const vertaling = async () => (await table("meta", "get", "nummers")) ?? { id: {}, versie: {} };
async function onthoudNummer(soort, van, naar) {
  const n = await vertaling(); n[soort][van] = naar;
  for (const k of ["id", "versie"]) { const sleutels = Object.keys(n[k]); for (const oud of sleutels.slice(0, Math.max(0, sleutels.length - 500))) delete n[k][oud]; }
  await table("meta", "put", n, "nummers");
}

// ───────── Wat vraagt de app? ─────────
/** Een wijziging die we kunnen bewaren, of null. */
function herken(method, url, body) {
  const p = url.pathname, plek = Object.keys(PLEK).find((k) => p === PADEN[k] || /^\/-?\d+$/.test(p.startsWith(PADEN[k]) ? p.slice(PADEN[k].length) : ""));
  if (plek) {
    const id = p.slice(PADEN[plek].length + 1); if (!id) return method === "POST" ? { soort: plek, op: "maak", velden: uitBody(plek, body) } : null;
    return method === "PATCH" ? { soort: plek, id, op: "wijzig", velden: uitBody(plek, body) } : method === "DELETE" ? { soort: plek, id, op: "weg" } : null;
  }
  // De eerste lijst, agenda of adresboek van een omgeving: die maakt je cloud zelf, met de naam van de omgeving.
  const thuis = method === "POST" && /^\/api\/omgevingen\/(\d+)\/thuis$/.exec(p), eerste = thuis && Object.keys(PLEK).find((k) => PLEK[k] === body.soort);
  if (thuis) return eerste ? { soort: eerste, op: "maak", thuis: Number(thuis[1]), velden: {} } : null;
  const m = /^\/api\/(taken|notities|events|contacts)(?:\/(-?[A-Za-z0-9_-]+))?(?:\/(klaar|terugzetten))?$/.exec(p);
  if (m && !(m[1] === "contacts" && m[2] === "terugzetten")) {
    const [, soort, id, daad] = m;
    if (!id) return method === "POST" ? { soort, op: "maak", velden: uitBody(soort, body), tz: body.tz } : null;
    if (daad) return method !== "POST" || !["taken", "notities"].includes(soort) ? null : daad === "terugzetten" ? { soort, id, op: "terug" } : soort === "taken" ? { soort, id, op: "klaar", klaar: !!body.klaar, datum: body.datum } : null;
    if (method === "DELETE") return { soort, id, op: "weg", ...(url.searchParams.get("occurrence") ? { keer: Number(url.searchParams.get("occurrence")), deel: url.searchParams.get("deel") ?? "een" } : {}) };
    return method === (soort === "contacts" ? "PUT" : "PATCH") ? { soort, id, op: "wijzig", velden: uitBody(soort, body), tz: body.tz } : null;
  }
  const uur = /^\/api\/uren(?:\/([0-9a-f-]{36}|wacht-\d+))?$/.exec(p);
  if (uur) {
    if (method === "DELETE" && uur[1]) return { soort: "uren", id: uur[1], op: "weg" };
    return method === (uur[1] ? "PATCH" : "POST") ? { soort: "uren", ...(uur[1] ? { id: uur[1], op: "wijzig" } : { op: "maak" }), velden: uitBody("uren", body) } : null;
  }
  if (p === "/api/uren/klok" && method === "POST") return { soort: "klok", id: "klok", op: "start", body };
  if (p === "/api/uren/klok/stop" && method === "POST") return { soort: "klok", id: "klok", op: "stop", body };
  if (p === "/api/uren/week" && method === "PUT") return { soort: "week", items: body.items ?? [] };
  const bestand = /^\/api\/bestanden\/(?:(map)|(-?\d+)(\/terugzetten)?)$/.exec(p);
  if (bestand) {
    const [, map, id, terug] = bestand;
    if (map || terug) return method !== "POST" ? null : map ? { soort: "bestanden", op: "maak", velden: { naam: body.naam, map: body.map ?? null }, hergebruik: !!body.hergebruik, hier: !!body.hier } : { soort: "bestanden", id, op: "terug" };
    return method === "DELETE" ? { soort: "bestanden", id, op: "weg" } : method === "PATCH" ? { soort: "bestanden", id, op: "wijzig", velden: uitBody("bestanden", body) } : null;
  }
  const foto = /^\/api\/photos\/(\d+)(\/restore)?$/.exec(p);
  if (foto) return foto[2] ? (method === "POST" ? { soort: "photos", id: foto[1], op: "terug" } : null) : method === "DELETE" ? { soort: "photos", id: foto[1], op: "weg" } : method === "PATCH" ? { soort: "photos", id: foto[1], op: "wijzig", velden: uitBody("photos", body) } : null;
  const reeks = /^\/api\/events\/(-?\d+)\/reeks$/.exec(p);
  if (reeks && method === "POST") return { soort: "events", id: reeks[1], op: "reeks", keer: body.occurrence, deel: body.deel, velden: uitBody("events", body), tz: body.tz };
  const bericht = /^\/api\/mail\/messages\/(\d+)$/.exec(p);
  if (bericht && method === "PATCH") return { soort: "mail", ids: [bericht[1]], op: "wijzig", velden: uitBody("mail", body) };
  if (p === "/api/mail/bulk" && method === "POST" && !body.addLabel && !body.removeLabel) return { soort: "mail", ids: (body.ids ?? []).map(String), bulk: true, op: "wijzig", velden: uitBody("mail", body) };
  if (/^\/api\/mail\/(send|later)$/.test(p) && method === "POST") return { soort: "post", op: "maak", body };
  const concept = /^\/api\/mail\/drafts\/([A-Za-z0-9_-]+)$/.exec(p);
  if (concept && ["PUT", "DELETE"].includes(method)) return { soort: "concept", id: concept[1], op: method === "PUT" ? "zet" : "weg", body };
  const post = /^\/api\/mail\/outbox\/(wacht-[\w-]+)(\/concept)?$/.exec(p);
  return post && (post[2] ? method === "POST" : method === "DELETE") ? { soort: "post", id: post[1], op: "terug", concept: !!post[2] } : null;
}

// ───────── Hoe iets er nu uitziet ─────────
/** Alle wachtende wijzigingen van één onderdeel op elkaar: zo ziet het er voor jou uit. weg = verwijderd. */
function stapel(rijen) {
  // stappen = wat er met de keren van een reeks gebeurt, in de volgorde waarin jij het deed: opschuiven, of een keer eruit.
  const eerste = rijen[0], s = { id: eerste.item, basis: eerste.basis, nu: eerste.basis, weg: false, stappen: [], van: eerste.van, rijen };
  for (const r of rijen) {
    if (r.op === "maak") s.nu = zet({ ...LEEG[r.soort], id: r.soort in PLEK ? Number(r.item) : r.item, ...(r.soort in PLEK || r.soort === "notities" || r.soort === "bestanden" ? { omgeving: r.omgeving ?? null } : {}), ...(r.van?.deel === "een" ? { uid: "#" } : {}) }, r.velden);
    else if (r.op === "wijzig") { const was = s.nu?.start; s.nu = zet(s.nu, r.velden); if (r.soort === "events" && s.nu.start !== was) s.stappen.push({ op: r.created, schuif: s.nu.start - was }); }
    else if (r.op === "klaar") s.nu = { ...s.nu, klaar: r.klaar ? r.created : null };
    else if (r.op === "terug") { s.weg = false; s.nu = { ...s.nu, weg: null }; }
    else if (r.op === "weg") { if (r.keer) s.stappen.push({ op: r.created, keer: r.keer, deel: r.deel }); else s.weg = true; }
    const versie = r.versies.at(-1);
    if (r.soort === "contacts") s.nu = { ...s.nu, revision: versie }; else if (r.soort === "events") s.nu = { ...s.nu, updated: versie }; else if (r.soort !== "mail") s.nu = { ...s.nu, gewijzigd: versie };
  }
  return s;
}
function stapels(rijen, soort) {
  const m = new Map(); for (const r of rijen) if (r.soort === soort) m.set(r.item, [...(m.get(r.item) ?? []), r]);
  const st = [...m.values()].map(stapel);
  for (const r of rijen) if (r.van && r.soort === soort) {
    let reeks = st.find((s) => s.id === r.van.id); if (!reeks) st.push(reeks = { id: r.van.id, basis: r.van.basis, nu: r.van.basis, weg: false, stappen: [], rijen: [], alleenKeren: true });
    reeks.stappen.push({ op: r.created, keer: r.van.keer, deel: r.van.deel, naar: r.item });
  }
  for (const s of st) s.stappen.sort((a, b) => a.op - b.op);
  return st.sort((a, b) => Number(!!a.van) - Number(!!b.van)); // eerst de reeks zelf: wat eruit komt rekent daarop
}
const inLijst = (n) => {
  const { tekst, ...rest } = n; if (tekst === undefined) return n;
  const punten = tekst.match(/[☐☑]/g) ?? [];
  return { ...rest, begin: tekst.replace(/\s+/g, " ").trim().slice(0, 160), kaart: tekst.slice(0, 400).trim(), lijstje: punten.length ? { klaar: punten.filter((p) => p === "☑").length, totaal: punten.length } : undefined };
};
/** Een map in Bestanden, met wat je hier wijzigde en met de bestanden die nog weg moeten. */
const alsBestand = (r) => ({ ...LEEG.bestanden, id: Number(r.item), naam: r.naam, map: r.map, isMap: false, grootte: r.grootte, gewijzigd: r.gewijzigd, soort: toonbaar(r.type), wacht: true, omgeving: r.omgeving ?? null });
/** Alleen wat een browser zonder gevaar kan tonen; de rest is een download. */
const toonbaar = (type) => (/^(image\/(png|jpeg|gif|webp|avif|bmp)|video\/[\w.-]+|audio\/[\w.-]+|application\/pdf|text\/plain)$/.test(type) ? type : null);
/** De volgorde van een map, net zoals je cloud hem geeft (SORT in src/bestanden/routes.ts). */
function bestandVolgorde(p) {
  const naam = (a, b) => a.naam.localeCompare(b.naam, "nl"), achter = (x) => (x.naam.includes(".") ? x.naam.slice(x.naam.lastIndexOf(".") + 1).toLowerCase() : ""), hoe = p.get("sorteer");
  const op = { "naam-af": (a, b) => naam(b, a), nieuw: (a, b) => b.gewijzigd - a.gewijzigd, oud: (a, b) => a.gewijzigd - b.gewijzigd, groot: (a, b) => b.grootte - a.grootte, klein: (a, b) => a.grootte - b.grootte, soort: (a, b) => (achter(a) < achter(b) ? -1 : achter(a) > achter(b) ? 1 : naam(a, b)) }[hoe] ?? naam;
  return (a, b) => (p.get("tussen") ? 0 : Number(b.isMap) - Number(a.isMap)) || op(a, b);
}
function overBestanden(url, data, st, rijen, hier = () => true) {
  const p = url.searchParams, map = p.get("map") ?? ""; if (data.offline || p.get("q")) return data;
  let items = [...data.items], { totaal } = data; const erbij = rijen.filter((r) => r.soort === "upload").map((r) => ({ id: r.item, nu: alsBestand(r) }));
  for (const s of [...st, ...erbij]) {
    const plek = items.findIndex((x) => String(x.id) === s.id), hoort = !s.weg && !p.get("prullenbak") && String(s.nu.map ?? "") === map && (!p.get("mappen") || s.nu.isMap) && (plek >= 0 || hier("bestand", s.id, s.nu));
    if (plek >= 0) { if (hoort) items[plek] = { ...items[plek], ...s.nu, id: items[plek].id }; else { items.splice(plek, 1); totaal--; } }
    else if (hoort) { totaal++; if (!Number(p.get("vanaf") ?? 0)) items.push({ ...s.nu, id: Number(s.id) }); }
  }
  if (!p.get("prullenbak")) items.sort(bestandVolgorde(p));
  return { ...data, totaal, items };
}
function overFotos(url, data, st, hier) {
  const p = url.searchParams, los = ["album", "videos", "q", "tag", "person", "gebied", "before", "trash"].some((k) => p.has(k)), rijen = [...data];
  for (const s of st) {
    const plek = rijen.findIndex((x) => String(x.id) === s.id), hoort = !s.weg && (!p.get("favorites") || !!s.nu.is_favorite);
    if (plek >= 0) { if (hoort) rijen[plek] = { ...rijen[plek], ...s.nu }; else if (!p.get("trash")) rijen.splice(plek, 1); }
    else if (hoort && !los && p.get("favorites") && s.nu.filename && hier("foto", s.id, s.nu)) rijen.push(s.nu);
  }
  return rijen.sort((a, b) => b.taken_at - a.taken_at || b.id - a.id);
}
/** Uren in een lijst, met de optelling die erbij hoort. */
const urenPast = (p, u) => (!p.has("van") || u.dag >= p.get("van")) && (!p.has("tot") || u.dag <= p.get("tot")) && (!p.has("klant") || u.klant === p.get("klant")) && (!p.get("open") || u.declarabel && !u.gefactureerd && !u.afspraak);
const urenSom = (items) => ({ totaal: items.length, minuten: items.reduce((n, u) => n + u.minuten, 0), zelf: items.reduce((n, u) => n + (u.door ? 0 : u.minuten), 0), declarabel: items.reduce((n, u) => n + (u.declarabel ? u.minuten : 0), 0) });
function overUren(url, data, st) {
  const p = url.searchParams; let items = [...data.items]; const som = { totaal: data.totaal, minuten: data.minuten, zelf: data.zelf, declarabel: data.declarabel };
  const tel = (u, plus) => { const x = urenSom([u]); for (const k of Object.keys(som)) som[k] += plus * x[k]; };
  for (const s of st) {
    if (s.basis && urenPast(p, s.basis)) tel(s.basis, -1);
    items = items.filter((u) => u.id !== s.id); if (s.weg || !urenPast(p, s.nu)) continue;
    tel(s.nu, 1); if (!Number(p.get("vanaf") ?? 0)) items.push(s.nu);
  }
  return { ...data, ...som, items: items.sort((a, b) => (a.dag < b.dag ? 1 : a.dag > b.dag ? -1 : 0)).slice(0, Number(p.get("aantal") ?? 200)) };
}
/** Loopt de stopwatch, met wat jij hier zonder verbinding startte of stopte? */
const loopt = (nu, rijen) => rijen.filter((r) => r.soort === "klok").reduce((l, r) => (r.op === "start" ? { ...r.body, ...(r.samen ? { samen: r.samen } : {}) } : null), nu);
const afspraak = (e) => { const { occurrence_start, occurrence_end, recurring, ...rest } = e; return rest; };

/** Zoekt één ding in wat er op dit toestel staat: het los geopende, of een regel uit een lijst. Het nieuwste telt. */
async function losUitVoorraad(c, soort, id) {
  const cache = await kast(c), hits = [];
  for (const key of await cache.keys()) {
    const p = new URL(key.url).pathname, los = p === `${PADEN[soort]}/${id}`;
    if (!los && (p !== PADEN[soort] || soort === "notities")) continue; // in de lijst met notities staat de tekst niet
    hits.push({ key, los, op: Number(key.headers.get("X-Eigen-Cached-At")) });
  }
  for (const { key, los } of hits.sort((a, b) => b.op - a.op)) {
    const r = await cache.match(key); if (!r) continue;
    const data = await r.json(), gevonden = los ? data : (Array.isArray(data) ? data : data.items ?? []).find((x) => String(x.id) === String(id));
    if (gevonden) return soort === "events" ? afspraak(gevonden) : gevonden;
  }
  return null;
}

// ───────── De laag over wat je leest ─────────
const vrij = (a, b) => (a === null || a === undefined ? (b === null || b === undefined ? 0 : 1) : b === null || b === undefined ? -1 : a < b ? -1 : a > b ? 1 : 0);
const VOLGORDE = {
  taken: (a, b) => vrij(a.datum, b.datum) || vrij(a.herinnering, b.herinnering) || a.id - b.id,
  notities: (a, b) => Number(!!b.vast) - Number(!!a.vast) || b.gewijzigd - a.gewijzigd,
};
/** Notities op titel of op wanneer je ze maakte; vastgezet blijft voorop en zonder titel komt achteraan. */
function notitieVolgorde(p) {
  const hoe = p.get("sorteer"), gemaakt = (n) => n.gemaakt ?? n.gewijzigd, naam = (n) => n.titel.toLowerCase(), op = {
    gemaakt: (a, b) => gemaakt(b) - gemaakt(a), titel: (a, b) => Number(!a.titel) - Number(!b.titel) || (naam(a) < naam(b) ? -1 : naam(a) > naam(b) ? 1 : 0),
  }[hoe];
  return op ? (a, b) => Number(!!b.vast) - Number(!!a.vast) || op(a, b) || VOLGORDE.notities(a, b) : VOLGORDE.notities;
}
/** Per lijst bij elkaar: Mijn taken voorop en de rest in de volgorde waarin ze al stonden. */
function taakVolgorde(p, items) {
  if (p.get("sorteer") !== "lijst") return VOLGORDE.taken;
  const plek = new Map([[null, -1]]); for (const t of items) if (!plek.has(t.lijst ?? null)) plek.set(t.lijst, plek.size);
  return (a, b) => plek.get(a.lijst ?? null) - plek.get(b.lijst ?? null) || VOLGORDE.taken(a, b);
}
/** Hoort deze taak of notitie in de lijst waar naar gevraagd is? null = dat weten we hier niet; dan blijft hij staan waar hij stond. */
function past(soort, p, t) {
  if (p.get("q")) return null;
  if (soort === "notities") return !p.get("prullenbak");
  if (p.get("voor")) return null;
  return !!p.get("klaar") === !!t.klaar && (!p.has("van") || !!t.datum && t.datum >= p.get("van")) && (!p.has("tot") || !!t.datum && t.datum <= p.get("tot")) && (!p.has("zonder") || !t.datum) && (!p.has("lijst") || String(t.lijst ?? "geen") === p.get("lijst"));
}
function overLijst(soort, url, data, st, hier) {
  const p = url.searchParams, items = [...data.items]; let totaal = data.totaal, geraakt = false;
  for (const s of st) {
    const plek = items.findIndex((x) => String(x.id) === s.id), hoort = s.weg || !hier(s.nu, plek >= 0) ? false : past(soort, p, s.nu) ?? plek >= 0;
    const nieuw = soort === "notities" ? (s.nu.tekst === undefined ? s.nu : inLijst(s.nu)) : s.nu;
    if (plek >= 0 && !hoort) { items.splice(plek, 1); totaal--; geraakt = true; }
    else if (plek >= 0) { items[plek] = { ...items[plek], ...nieuw }; geraakt = true; }
    else if (hoort && !Number(p.get("vanaf") ?? 0)) { items.push(nieuw); totaal++; geraakt = true; }
  }
  if (geraakt && !p.get("klaar") && !p.get("prullenbak")) items.sort(soort === "taken" ? taakVolgorde(p, items) : notitieVolgorde(p));
  return { ...data, items, totaal };
}
function overAgenda(url, data, st) {
  const van = Number(url.searchParams.get("from")), tot = Number(url.searchParams.get("to")); if (url.searchParams.has("q")) return data;
  let rijen = data; const eruit = {};
  for (const s of st) {
    const eigen = rijen.filter((e) => String(e.id) === s.id), rest = rijen.filter((e) => String(e.id) !== s.id); if (s.weg) { rijen = rest; continue; }
    const duur = s.nu.end - s.nu.start;
    // Een reeks rekent je cloud uit; tot die tijd schuiven de keren die we kennen mee, en van een nieuwe reeks zie je de eerste keer.
    let keren = [{ k: s.nu.start }], stappen = s.stappen.filter((x) => x.keer);
    if (s.basis?.rrule && s.nu.rrule) { keren = eigen.map((e) => ({ k: e.occurrence_start, e })); stappen = s.stappen; }
    else if (s.van?.deel === "volgend" && s.nu.rrule && s.nu.rrule === s.van.basis.rrule) keren = (eruit[s.id] ?? []).map((x) => ({ k: x.k + s.nu.start - s.van.keer }));
    for (const x of stappen) {
      if (x.schuif) { keren = keren.map((y) => ({ ...y, k: y.k + x.schuif })); continue; }
      const weg = (y) => (x.deel === "volgend" ? y.k >= x.keer : y.k === x.keer);
      if (x.naar) eruit[x.naar] = keren.filter(weg); keren = keren.filter((y) => !weg(y));
    }
    rijen = [...rest, ...keren.map(({ k, e }) => (s.alleenKeren && e ? e : { ...s.nu, id: Number(s.id), occurrence_start: k, occurrence_end: k + duur, recurring: !!s.nu.rrule }))
      .filter((e) => e.occurrence_start < tot && Math.max(e.occurrence_end, e.occurrence_start + 1) > van)];
  }
  return rijen.sort((a, b) => a.occurrence_start - b.occurrence_start);
}
function overMail(url, data, st) {
  const p = url.searchParams, map = p.get("folder"), los = !!(p.get("q") || p.get("label"));
  let rijen = [...data];
  for (const s of st) {
    const plek = rijen.findIndex((m) => String(m.id) === s.id), hoort = los || (p.get("starred") ? !!s.nu?.is_starred : !map || s.nu?.folder === map);
    if (plek >= 0) { if (s.nu?.folder === undefined && !p.get("starred") || hoort) rijen[plek] = { ...rijen[plek], ...s.nu }; else rijen.splice(plek, 1); }
    else if (!los && hoort && map && s.nu.date && !p.has("before") && s.basis?.folder !== map) rijen.push(s.nu);
  }
  return rijen.sort((a, b) => Number(b.returned ?? 0) - Number(a.returned ?? 0) || b.date - a.date || b.id - a.id);
}
function overMappen(data, st) {
  const folders = data.folders.map((f) => ({ ...f }));
  for (const s of st) for (const [m, plus] of [[s.basis, -1], [s.nu, 1]]) { const f = m && !m.is_read && folders.find((x) => x.folder === m.folder); if (f) f.unread = Math.max(0, f.unread + plus); }
  return { ...data, folders };
}
/** Je lijsten, agenda's of adresboeken, met wat je hier maakte of een andere naam gaf. `was` = het nummer dat iets hier eerst had. */
function overPlekken(soort, data, rijen, nummers) {
  const st = stapels(rijen, soort), was = new Map(Object.entries(nummers).filter(([k]) => k.startsWith(`${soort}:`)).map(([k, v]) => [v, Number(k.slice(soort.length + 1))]));
  const uit = data.map((x) => ({ ...x, ...st.find((s) => s.id === String(x.id))?.nu, id: x.id, ...(was.has(x.id) ? { was: was.get(x.id) } : {}) }));
  for (const s of st) if (tijdelijk(s.id) && !s.weg) uit.push(s.nu);
  if (soort === "lijsten") for (const { basis, nu, weg } of stapels(rijen, "taken")) for (const [t, plus] of [[basis, -1], [weg ? null : nu, 1]]) { const l = t && !t.klaar && !t.weg && uit.find((x) => x.id === (t.lijst ?? null)); if (l) l.open = Math.max(0, l.open + plus); }
  return uit;
}
/** Hetzelfde bij je omgevingen: daar staat wat waar hoort. */
function overOmgevingen(data, rijen) {
  const dingen = { ...data.dingen };
  for (const [soort, ding] of Object.entries(PLEK)) for (const s of stapels(rijen, soort)) {
    const naam = s.nu[NAAM[soort]], lijst = dingen[ding] ?? [];
    if (!tijdelijk(s.id)) dingen[ding] = lijst.map((d) => (String(d.id) === s.id ? { ...d, naam } : d));
    else if (!s.weg) dingen[ding] = [...lijst, { id: Number(s.id), naam, nieuw: true, omgeving: s.nu.omgeving ?? data.lijst[0]?.id ?? null }];
  }
  return { ...data, dingen };
}
const wachtPost = (r) => ({ id: r.item, status: "wacht", created: r.created, updated: r.created, attempts: 0, error: r.error ?? null, sent_id: null, mail: r.body, deliveries: [], sendAt: null });

/** Een antwoord van je cloud of van dit toestel, met daar overheen wat er nog wacht. */
async function bovenop(request, response, c) {
  const url = new URL(request.url), p = url.pathname;
  const plek = p === "/api/omgevingen" ? "omgevingen" : Object.keys(PLEK).find((k) => p === PADEN[k]);
  if (plek && c?.queue && response.ok && vanCloud(response)) {
    const rijen = await wachtend(c), nummers = (await vertaling()).id; if (!rijen.some((r) => r.soort in PLEK || r.soort === "taken") && !Object.keys(nummers).some((k) => k.startsWith(`${plek}:`))) return response;
    const data = await response.json(); return json(plek === "omgevingen" ? overOmgevingen(data, rijen) : overPlekken(plek, data, rijen, nummers));
  }
  const soort = p === "/api/uren/klok" ? "klok" : Object.keys(PADEN).find((k) => p === PADEN[k] || p.startsWith(PADEN[k] + "/")) ?? (p === "/api/mail/folders" ? "mail" : p === "/api/mail/outbox" ? "post" : p === "/api/mail/drafts" ? "concept" : null);
  if (/\/inhoud\//.test(p) || !soort || !c?.queue || !response.ok || !vanCloud(response)) return response;
  const rijen = (await wachtend(c)).filter((r) => r.soort === soort || soort === "bestanden" && r.doel === soort); if (!rijen.length) return response;
  let data = await response.clone().json(); const st = soort in PADEN ? stapels(rijen, soort) : [], hier = (await omgevingVan(url, c)) ?? (() => true);
  if (soort === "post") {
    const eigen = wieVan(c).split(":")[1], vak = (u) => u.searchParams.get("postvak") ?? eigen;
    data = [...rijen.filter((r) => vak(new URL(r.url, url)) === vak(url)).map(wachtPost), ...data];
  } else if (soort === "concept") for (const r of rijen) { data = data.filter((d) => d.id !== r.item); if (r.op === "zet") data.unshift({ id: r.item, mail: r.body, updated: r.versies.at(-1) }); }
  else if (soort === "klok") data = { ...data, loopt: loopt(data.loopt, rijen) };
  else if (p === "/api/bestanden") data = overBestanden(url, data, st, rijen, hier);
  else if (p === "/api/photos") data = overFotos(url, data, st, hier);
  else if (p === "/api/uren") data = overUren(url, data, st);
  else if (p === "/api/uren/voorstellen") data = { ...data, items: data.items.filter((x) => !rijen.some((r) => r.velden?.bron === x.bron)) };
  else if (p === "/api/mail/folders") data = overMappen(data, st.filter((s) => mailHoort(hier, s.nu)));
  else if (p === "/api/mail/messages") data = overMail(url, data, st.filter((s) => mailHoort(hier, s.nu)));
  else if (p === "/api/events") data = overAgenda(url, data, st);
  else if (p === "/api/contacts") {
    for (const s of st) data = data.filter((x) => String(x.id) !== s.id).concat(s.weg ? [] : [s.nu]);
    data.sort((a, b) => a.name.localeCompare(b.name, "nl"));
  } else if (p === PADEN[soort]) data = overLijst(soort, url, data, st, (t, erin) => (soort === "taken" ? hier("takenlijst", t.lijst) : erin || hier("notitie", t.id, t)));
  else { const s = st.find((x) => p === `${PADEN[soort]}/${x.id}`); if (!s || s.alleenKeren) return response; data = { ...data, ...s.nu, id: data.id, ...(soort === "notities" ? { queued: true } : {}) }; }
  const headers = new Headers(response.headers); headers.delete("content-length"); headers.delete("content-encoding"); return new Response(JSON.stringify(data), { status: response.status, headers });
}
/** Iets wat je zonder verbinding maakte en nog niet in je cloud staat; of het echte nummer als het er intussen wel staat. */
async function alleenHier(request, c) {
  const url = new URL(request.url), map = url.pathname === "/api/bestanden" && url.searchParams.get("map");
  if (map && tijdelijk(map)) {
    const naar = (await vertaling()).id[`bestanden:${map}`]; if (naar !== undefined) { url.searchParams.set("map", naar); return { request: new Request(url, { credentials: "same-origin" }) }; }
    const rijen = (await wachtend(c)).filter((r) => r.soort === "bestanden" || r.doel === "bestanden"), st = stapels(rijen, "bestanden"), hier = st.find((x) => x.id === map); if (!hier || hier.weg) return { response: json({ error: "Niet gevonden" }, 404) };
    const pad = []; for (let x = hier; x; x = st.find((y) => y.id === String(x.nu.map))) pad.unshift({ id: Number(x.id), name: x.nu.naam });
    return { response: json(overBestanden(url, { pad, gedeeld: 0, totaal: 0, bewaarDagen: 30, items: [] }, st, rijen)) };
  }
  // De taken in een lijst die hier gemaakt is.
  const lijst = url.pathname === PADEN.taken && url.searchParams.get("lijst");
  if (lijst && tijdelijk(lijst)) {
    const naar = (await vertaling()).id[`lijsten:${lijst}`]; if (naar !== undefined) { url.searchParams.set("lijst", naar); return { request: new Request(url, { credentials: "same-origin" }) }; }
    const van = Number(url.searchParams.get("vanaf") ?? 0), aantal = Number(url.searchParams.get("aantal") ?? 100); url.searchParams.delete("vanaf");
    const { items, totaal } = overLijst("taken", url, { items: [], totaal: 0 }, stapels(await wachtend(c), "taken"), () => true); return { response: json({ totaal, items: items.slice(van, van + aantal) }) };
  }
  const m = /^\/api\/(taken|notities|events|contacts|uren|bestanden)\/(-\d+|wacht-[^/]+)(\/.*)?$/.exec(url.pathname); if (!m) return null;
  const naar = (await vertaling()).id[`${m[1]}:${m[2]}`]; if (naar !== undefined) return { request: new Request(new URL(`${PADEN[m[1]]}/${naar}${m[3] ?? ""}${url.search}`, url), { credentials: "same-origin" }) };
  const upload = m[1] === "bestanden" && (await wachtend(c)).find((r) => r.soort === "upload" && r.item === m[2]);
  if (upload && !m[3]) return { response: json(alsBestand(upload)) };
  if (upload && m[3].startsWith("/inhoud/")) {
    const type = toonbaar(upload.type), naam = encodeURIComponent(upload.naam);
    return { response: new Response(await inhoudVan(upload), { headers: { "Content-Type": type ?? "application/octet-stream", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": type === "application/pdf" ? "script-src 'none'; frame-ancestors 'self'" : "default-src 'none'; style-src 'unsafe-inline'; media-src 'self'; img-src 'self'; frame-ancestors 'self'; sandbox", ...(type && !url.searchParams.has("download") ? {} : { "Content-Disposition": ["attachment; filename*=UTF-8''", naam].join("") }) } }) };
  }
  const s = m[3] ? null : stapels(await wachtend(c), m[1]).find((x) => x.id === m[2]);
  return { response: s && !s.weg ? json(s.nu) : m[3] ? json({ error: "Dit kan zodra er weer verbinding is." }, 503) : json({ error: "Niet gevonden" }, 404) };
}
/** Een bewaard bericht dat je opent, is gelezen; je cloud hoort dat later. Koos je in Hoe Mail werkt iets anders, dan blijft het zoals het was. */
async function gelezen(request, response, c) {
  const id = /^\/api\/mail\/messages\/(\d+)$/.exec(new URL(request.url).pathname)?.[1]; if (!id || !c?.queue || !response.ok) return response;
  const m = await response.clone().json(), rij = await losUitVoorraad(c, "mail", id);
  const ik = await (await (await kast(c)).match("/api/me"))?.json();
  if ((ik?.user?.mailgedrag?.gelezen ?? "meteen") !== "meteen") return json({ ...m, is_read: rij?.is_read ?? m.is_read });
  if (!(rij?.is_read ?? m.is_read)) await bewaar({ soort: "mail", ids: [id], op: "wijzig", velden: { is_read: 1 }, stil: true }, new URL(request.url), c);
  return json({ ...m, is_read: 1 });
}

// ───────── Een wijziging bewaren ─────────
const fout = (error, status) => json({ error }, status);
/** `poging` = het verzoek dat al (misschien) wegging, met zijn nummer. */
function bewaar(w, url, c, poging = null) {
  return opBeurt(async () => {
    const rijen = await wachtend(c), wie = wieVan(c), pad = url.pathname + url.search;
    if (!w.stil && rijen.filter((r) => !r.stil).length >= MAX_WACHT) return fout("Er wachten al te veel wijzigingen op dit apparaat. Verbind eerst met je cloud.", 507);
    const nieuw = (x) => { const op = nuNummer(); return { id: crypto.randomUUID(), wie, status: "pending", created: op, versies: [op], url: pad, soort: w.soort, op: w.op, ...(w.tz ? { tz: w.tz } : {}), ...(w.stil ? { stil: true } : {}), ...(poging ? { verstuurd: poging } : {}), ...x }; };
    const klaar = async (r, uit) => { if (r) await table("queue", "put", r); return json({ ...uit, ok: true, queued: true }, 202); };

    if (w.soort === "post") {
      if (w.op === "maak") {
        const r = nieuw({ item: `wacht-${crypto.randomUUID()}`, body: w.body }); return klaar(r, { id: null, outboxId: r.item, status: "wacht", wacht: true });
      }
      const r = rijen.find((x) => x.item === w.id); if (!r) return fout("Dit bericht is al verstuurd. Kijk bij Postvak uit.", 404);
      if (r.verstuurd) return fout("Dit bericht is misschien al onderweg. Kijk zodra er verbinding is bij Postvak uit.", 409);
      await table("queue", "delete", r.id); if (!w.concept) return klaar(null, {});
      return json({ id: crypto.randomUUID(), mail: r.body });
    }
    if (w.soort === "concept") {
      const oud = rijen.filter((r) => r.soort === "concept" && r.item === w.id && !r.verstuurd); for (const r of oud) await table("queue", "delete", r.id);
      // Bestond het concept alleen hier, dan is er na het weggooien niets meer te doen.
      if (w.op === "weg" && oud.some((r) => r.nieuw)) return klaar(null, {});
      const r = nieuw({ item: w.id, body: w.body, nieuw: oud[0]?.nieuw ?? !!w.nieuw, versie: oud[0] ? oud[0].versie : w.versie ?? null }); r.versies = [...oud.flatMap((x) => x.versies), ...r.versies];
      return klaar(r, { id: w.id, updated: r.versies.at(-1) });
    }
    if (w.soort === "mail") {
      const before = [];
      for (const id of w.ids) {
        const eigen = rijen.filter((r) => r.soort === "mail" && r.item === id), nu = eigen.length ? stapel(eigen).nu : await losUitVoorraad(c, "mail", id), open = eigen.findLast((r) => !r.verstuurd);
        before.push({ id: Number(id), folder: nu?.folder, until: nu?.snoozed_until ?? null });
        if (open) await table("queue", "put", { ...open, velden: { ...open.velden, ...w.velden }, stil: !!(open.stil && w.stil) });
        // Bij meer berichten tegelijk gaat straks elk bericht apart; het nummer van de poging hoort bij het geheel. Nog eens zetten kan geen kwaad.
        else await table("queue", "put", nieuw({ item: id, velden: w.velden, basis: nu ?? { id: Number(id) }, url: `${PADEN.mail}/${id}${url.search}`, ...(w.bulk ? { verstuurd: undefined } : {}) }));
      }
      return json({ ok: true, queued: true, changed: before.length, before }, 202);
    }

    if (w.soort === "klok") {
      const c1 = await kast(c), oud = await (await c1.match("/api/uren/klok"))?.json(), eigen = rijen.filter((r) => r.soort === "klok"), nu = loopt(oud?.loopt ?? null, eigen), laatst = eigen.at(-1);
      if (!oud) return fout("Dit kan zodra er weer verbinding is.", 503);
      if (w.op === "start") {
        const project = w.body.project ?? null, bij = !w.body.klant && project ? oud.samen?.find((x) => x.id === project) : null;
        const body = { klant: w.body.klant ?? null, project, tekst: w.body.tekst?.trim() ?? nu?.tekst ?? "", begin: Math.min(Date.now(), w.body.begin ?? nu?.begin ?? Date.now()) }, x = { item: "klok", body, ...(bij ? { samen: `${bij.klant}, ${bij.naam}` } : { samen: undefined }) };
        const r = laatst?.op === "start" ? { ...laatst, ...x, status: "pending" } : nieuw({ ...x, basis: { begin: nu?.begin ?? null } });
        await table("queue", "put", r); return json({ loopt: loopt(null, [r]) }, 202);
      }
      if (!nu) return fout("De stopwatch loopt niet", 409);
      // Startte hij ook hier, dan hoeft je cloud er niets van te weten; alleen de uren gaan erheen.
      const alleenHier = laatst?.op === "start" && laatst.basis.begin === null;
      if (alleenHier) await table("queue", "delete", laatst.id); else await table("queue", "put", nieuw({ item: "klok", body: { tekst: nu.tekst }, basis: { begin: laatst?.op === "start" ? laatst.body.begin : nu.begin } }));
      if (w.body.weg) return json({ uren: null }, 202);
      const stap = oud.keuzes?.afronden || 1, precies = Math.max(1, Math.round((Date.now() - nu.begin) / 60_000)), d = new Date(nu.begin), op = nuNummer();
      const r = nieuw({ soort: "uren", op: "maak", item: `wacht-${op}`, created: op, url: PADEN.uren, naKlok: !alleenHier, velden: { klant: nu.klant, project: nu.project, tekst: nu.tekst, declarabel: !!nu.klant, dag: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`, minuten: Math.min(1440, Math.ceil(precies / stap) * stap) } });
      await table("queue", "put", r); return json({ uren: { ...stapel([r]).nu, ...(nu.samen ? { samen: { klant: nu.samen, project: "" } } : {}) }, lang: precies > 720 }, 202);
    }

    const upload = w.soort === "bestanden" && w.id && rijen.find((r) => r.soort === "upload" && r.item === String(w.id));
    if (upload) {
      if (w.op === "weg") { await table("queue", "delete", upload.id); return klaar(null, {}); }
      if (w.op !== "wijzig" || upload.bezig) return fout("Dit kan zodra er weer verbinding is.", 503);
      const r = { ...upload, ...w.velden, versies: [...upload.versies, nuNummer()], status: "pending" }; return klaar(r, alsBestand(r));
    }

    if (w.thuis) {
      // Maakte je hem net al, dan is dat hem.
      const al = rijen.find((r) => r.soort === w.soort && r.op === "maak" && r.omgeving === w.thuis); if (al) return json({ id: Number(al.item), ok: true, queued: true }, 202);
      const o = (await omgevingen(c))?.lijst.find((x) => x.id === w.thuis); if (!o) return fout("Dit kan zodra er weer verbinding is.", 503);
      w = { ...w, omgeving: o.id, velden: w.soort === "agendas" ? { name: o.naam, color: o.kleur } : { naam: o.naam } };
    }
    if (w.op === "maak") {
      const op = nuNummer(), r = nieuw({ ...(w.thuis ? { thuis: w.thuis } : {}), ...(w.hergebruik ? { hergebruik: true } : {}), ...(w.hier ? { hier: true } : {}), omgeving: w.omgeving ?? null, item: zonderNummer(w.soort) ? `wacht-${op}` : String(-op), velden: w.velden });
      if (w.soort === "contacts" && !w.velden.name?.trim() || w.soort === "taken" && !w.velden.titel?.trim() || w.soort === "bestanden" && !w.velden.naam?.trim() || w.soort in PLEK && !w.velden[NAAM[w.soort]]?.trim()) return fout("Vul eerst een naam in.", 400);
      const nu = stapel([r]).nu; return klaar(r, w.soort === "contacts" ? { id: r.item } : { ...nu, id: w.soort === "uren" ? r.item : Number(r.item) });
    }
    const eigen = rijen.filter((r) => r.soort === w.soort && r.item === String(w.id)), s = eigen.length ? stapel(eigen) : null, laatst = eigen.at(-1);
    const basis = s ? s.nu : await losUitVoorraad(c, w.soort, w.id);
    if (!basis) return fout("Dit staat niet op dit apparaat. Je kunt het wijzigen zodra er verbinding is.", 503);
    // Een lijst of agenda die al in je cloud staat gooi je pas weg als er verbinding is: anderen kunnen er intussen iets in zetten.
    if (w.op === "weg" && w.soort in PLEK && !tijdelijk(w.id)) return fout("Dit kan zodra er weer verbinding is.", 503);
    if (basis.weg && ["bestanden", "photos"].includes(w.soort)) return fout("Dit kan zodra er weer verbinding is.", 503); // uit de prullenbak: pas als je cloud erbij is
    const antwoord = (rijtjes) => { const t = stapel(rijtjes); return w.soort === "contacts" ? { revision: t.nu.revision } : w.soort === "notities" ? (({ tekst, ...rest }) => rest)(t.nu) : t.nu; };
    const maak = eigen.find((r) => r.op === "maak" && !r.verstuurd), eruit = rijen.filter((r) => r.van?.id === String(w.id));
    // Na het weghalen kun je uren met één tik terugzetten; daarvoor wil de app weten wat het was.
    const wegUit = w.soort === "uren" ? { terug: Object.fromEntries(["klant", "project", "dag", "minuten", "tekst", "declarabel", "soort"].map((k) => [k, basis[k] ?? null])) } : {};
    let reeks;
    if (w.op === "reeks") {
      const { keer, velden } = w;
      if (w.deel === "een" || w.deel === "volgend" && keer > basis.start) {
        const op = nuNummer(), r = nieuw({ item: String(-op), op: "maak", velden: w.deel === "een" ? { ...velden, rrule: null } : velden, van: { id: String(w.id), keer, deel: w.deel, basis } }); return klaar(r, { id: Number(r.item) });
      }
      // De hele reeks: de andere keren schuiven evenveel op als de keer die je open had.
      const start = basis.start + velden.start - keer; reeks = keer; w = { ...w, op: "wijzig", velden: { ...velden, start, end: start + velden.end - velden.start } };
    }

    if (w.op === "wijzig") {
      const velden = Object.fromEntries(Object.entries(w.velden).filter(([k, v]) => !gelijk(v, lees(basis, k))));
      if (laatst && !laatst.verstuurd && ["maak", "wijzig"].includes(laatst.op) && !eruit.some((r) => r.created > laatst.created)) {
        // De keer die je open had, was hier misschien al opgeschoven; je cloud kent hem nog op de oude tijd.
        if (reeks && laatst.op === "wijzig" && !laatst.reeks) reeks -= basis.start - laatst.basis.start; else if (reeks) reeks = laatst.reeks;
        const r = { ...laatst, thuis: undefined, ...(reeks ? { reeks } : {}), ...(w.tz ? { tz: w.tz } : {}), velden: { ...laatst.velden, ...velden }, versies: [...laatst.versies.slice(-20), nuNummer()], status: laatst.status === "botsing" ? "botsing" : "pending" };
        return klaar(r, antwoord([...eigen.slice(0, -1), r]));
      }
      const r = nieuw({ item: String(w.id), op: "wijzig", velden, basis, ...(reeks ? { reeks } : {}) }); return klaar(r, antwoord([...eigen, r]));
    }
    if (w.op === "klaar" && laatst?.op === "klaar" && !laatst.verstuurd && laatst.klaar !== w.klaar) { await table("queue", "delete", laatst.id); return klaar(null, eigen.length > 1 ? antwoord(eigen.slice(0, -1)) : laatst.basis); }
    if (w.op === "terug") {
      if (laatst?.op !== "weg" || laatst.verstuurd) return fout("Terugzetten kan zodra er weer verbinding is.", 503);
      await table("queue", "delete", laatst.id); return klaar(null, eigen.length > 1 ? antwoord(eigen.slice(0, -1)) : laatst.basis);
    }
    if (w.op === "weg" && !w.keer) {
      // Met de reeks gaan de losse keren mee; wat een eigen reeks werd, blijft.
      for (const r of eruit) if (!r.verstuurd) { if (r.van.deel === "een") await table("queue", "delete", r.id); else if (maak) await table("queue", "put", { ...r, van: undefined }); }
      if (w.soort in PLEK) await maakLos(rijen, w.soort, String(w.id), w.soort === "agendas");
      if (maak) {
        for (const r of eigen) await table("queue", "delete", r.id); const { van } = maak;
        // Een gewijzigde keer weggooien: dan is die keer ook uit de reeks weg.
        return klaar(van ? nieuw({ item: van.id, op: "weg", keer: van.keer, deel: van.deel, basis: van.basis, created: maak.created, url: [`${PADEN.events}/${van.id}`, new URLSearchParams({ occurrence: van.keer, deel: van.deel })].join("?") }) : null, wegUit);
      }
    }
    const r = nieuw({ item: String(w.id), basis, ...(w.op === "klaar" ? { klaar: w.klaar, datum: w.datum } : {}), ...(w.keer ? { keer: w.keer, deel: w.deel } : {}) });
    return klaar(r, w.op === "weg" ? wegUit : antwoord([...eigen, r]));
  });
}

/** Een lijst, agenda of adresboek dat alleen hier stond gaat weg. Wat erin stond, komt terug op je vaste plek; bij een agenda gaan de afspraken mee als je dat koos. */
async function maakLos(rijen, soort, item, alles = false) {
  for (const r of rijen) {
    if (wachtOp(r) !== `${soort}:${item}`) continue;
    const [veld] = WIJST[r.soort], { [veld]: _weg, ...rest } = r.velden;
    if (alles && r.op === "maak" && !r.van) { for (const x of rijen) if (x.soort === r.soort && x.item === r.item) await table("queue", "delete", x.id); }
    else await table("queue", "put", { ...r, velden: r.op === "maak" ? { ...rest, [veld]: r.van ? r.van.basis[veld] : null } : rest, status: "pending", error: undefined });
  }
}

/** Tijdelijke nummers en versies in een verzoek vervangen door de echte van je cloud. */
async function vertaal(w, saved, tekst) {
  const n = await vertaling(), url = new URL(saved.url), headers = Object.fromEntries(["content-type", "idempotency-key", "if-match", "if-none-match", "x-omgeving"].filter((k) => saved.headers.has(k)).map((k) => [k, saved.headers.get(k)]));
  let body = tekst, anders = false;
  const echt = w.id !== undefined ? n.id[`${w.soort}:${w.id}`] : undefined, id = echt ?? w.id;
  if (echt !== undefined) { url.pathname = url.pathname.replace(`/${w.id}`, `/${echt}`); anders = true; }
  const naar = (v) => n.versie[`${w.soort}:${w.id}:${v}`] ?? n.versie[`${w.soort}:${id}:${v}`];
  const oud = /^"[a-z]+-(.+)-(\d+)"$/.exec(headers["if-match"] ?? ""), nieuwe = oud && naar(oud[2]);
  if (oud && (nieuwe !== undefined || echt !== undefined)) { headers["if-match"] = headers["if-match"].replace(oud[1], String(id)).replace(new RegExp(`${oud[2]}"$`), `${nieuwe ?? oud[2]}"`); anders = true; }
  if (w.soort === "concept" && headers["if-none-match"] && naar("laatst") !== undefined) { delete headers["if-none-match"]; headers["if-match"] = `"draft-${id}-${naar("laatst")}"`; anders = true; }
  if (tekst && (WIJST[w.soort] || w.soort === "notities")) {
    const b = JSON.parse(tekst), versie = { notities: "basis", contacts: "revision" }[w.soort], v = versie && naar(b[versie]), [veld, plek] = WIJST[w.soort] ?? [], x = veld && n.id[`${plek}:${b[veld]}`];
    if (v !== undefined) b[versie] = v;
    if (x !== undefined) { b[veld] = x; if (w.velden) w.velden[veld] = x; }
    if (v !== undefined || x !== undefined) { body = JSON.stringify(b); anders = true; }
  }
  if (id !== undefined) w.id = String(id);
  return anders ? new Request(url, { method: saved.method, headers, body: body || undefined, credentials: "same-origin" }) : null;
}

/** Een hele week uren in één keer. Zonder verbinding wordt het een wijziging per vak. */
async function weekstaat(items, url, c) {
  const rijen = await wachtend(c); if (!cloudWeg && self.navigator.onLine && !items.some((x) => x.id && (tijdelijk(x.id) || rijen.some((r) => r.item === x.id)))) return null;
  for (const { id, ...v } of items) {
    if (!id && !v.minuten) continue;
    const w = !id ? { soort: "uren", op: "maak", velden: uitBody("uren", { ...v, declarabel: !!v.klant && !["admin", "werving"].includes(v.soort) }) } : v.minuten ? { soort: "uren", id, op: "wijzig", velden: { minuten: v.minuten } } : { soort: "uren", id, op: "weg" };
    if (id) w.id = (await vertaling()).id[`uren:${id}`] ?? id;
    const r = await bewaar(w, new URL(PADEN.uren + (id ? `/${w.id}` : ""), url), c); if (r.status >= 400) { await notify(); return r; }
  }
  await notify(); void werkBij().catch(() => {}); return json({ ok: true, queued: true }, 202);
}
/** Een wijziging uit de app: meteen naar je cloud als het kan, en anders bewaren en later bijwerken. null = hier niet te bewaren. */
async function wijzig(request, c) {
  if (!c?.enabled || !c.queue) return null;
  const url = new URL(request.url), groot = /\/mail\/(later|send|drafts\/[^/]+)$/.test(url.pathname) ? MAX_POST : 2 * 1024 ** 2;
  if (!/^\/api\/(taken|notities|events|contacts|mail|uren|bestanden|photos|calendars|adresboeken|omgevingen)(\/|$)/.test(url.pathname)) return null;
  const data = await limitedBody(request.clone().body, groot); if (!data) return null;
  const tekst = new TextDecoder().decode(data); let body; try { body = tekst ? JSON.parse(tekst) : {}; } catch { return null; }
  const w = herken(request.method, url, body); if (!w) return null;
  if (w.soort === "post" && w.op === "terug") return bewaar(w, url, c);
  if (w.soort === "week") return weekstaat(w.items, url, c);
  w.omgeving = Number(request.headers.get("x-omgeving")) || null; // iets nieuws hoort in wat er nú open staat, ook als het pas later in je cloud komt
  const anders = await vertaal(w, request, tekst);
  if (w.soort === "concept") { w.nieuw = request.headers.has("if-none-match") && !anders; w.versie = /-(\d+)"$/.exec((anders ?? request).headers.get("if-match") ?? "")?.[1] ?? null; }
  const rijen = await wachtend(c), eigen = (r) => r.soort === w.soort && (r.item === w.id || w.ids?.includes(r.item));
  // Hangt het aan iets wat nog wacht, dan sluit het achteraan. Weten we dat er geen verbinding is, dan proberen we het niet eerst.
  if (w.id && tijdelijk(w.id) || wachtOp(w) || rijen.some(eigen) || cloudWeg || !self.navigator.onLine) { const r = await bewaar(w, url, c); await notify(); void werkBij().catch(() => {}); return r; }
  const weg = anders ?? new Request(request.url, { method: request.method, headers: request.headers, body: tekst || undefined, credentials: "same-origin" }), poging = { op: Date.now(), key: weg.headers.get("idempotency-key") ?? crypto.randomUUID(), url: new URL(weg.url).pathname + new URL(weg.url).search, method: weg.method, headers: Object.fromEntries(weg.headers), body: anders ? await weg.clone().text() : tekst };
  poging.headers["idempotency-key"] = poging.key;
  let response;
  try { response = await verstuur(poging, w.soort === "post" || w.soort === "concept" ? 60_000 : GEDULD); } catch { /* geen verbinding of te lang stil */ }
  if (response && !storing(response)) { await zetWeg(false); if (response.status === 401) await nietIn(response); return response; }
  if (!response || !vanCloud(response)) await zetWeg(true);
  // Bij de stopwatch telt het moment: opnieuw versturen zou later stoppen. Tik je nog eens, dan gaat het zonder verbinding verder.
  if (w.soort === "klok") return fout("Je cloud gaf geen antwoord. Probeer het nog eens.", 503);
  const r = await bewaar(w, url, c, poging); await notify(); if (self.registration.sync) await self.registration.sync.register("eigen-edits").catch(() => {});
  return r;
}
/** Voor iets nieuws: de omgeving die open stond toen je het maakte (0 = Alles). */
const omgevingKop = (r) => (r.op === "maak" && r.omgeving !== undefined ? { "x-omgeving": String(r.omgeving ?? 0) } : {});
const verstuur = (v, ms) => fetch(v.url, { method: v.method, headers: v.headers, body: v.body || undefined, credentials: "same-origin", signal: AbortSignal.timeout(ms) });

/** Een bestand of foto die je zonder verbinding toevoegt, blijft op dit apparaat tot hij in je cloud staat. */
async function bewaarBestand({ file, url, omgeving }) {
  const c = await config(), naar = new URL(url, self.location.origin), foto = naar.pathname === "/api/photos/upload";
  if (!c?.enabled || !c.queue || await table("meta", "get", "signedOut")) throw new Error("De verbinding viel weg. Kies het bestand opnieuw.");
  if (file.size > MAX_BESTAND) throw new Error("Zonder verbinding kan een bestand hooguit 200 MB zijn. Kies het opnieuw als je verbinding hebt.");
  const vrij = await navigator.storage?.estimate?.().catch(() => null);
  await opBeurt(async () => {
    const rijen = (await wachtend(c)), samen = rijen.reduce((n, r) => n + (r.soort === "upload" ? r.grootte : 0), 0);
    if (rijen.length >= MAX_WACHT || samen + file.size > MAX_BESTANDEN || vrij?.quota && vrij.usage + file.size * 1.1 > vrij.quota) throw new Error("Er is op dit apparaat geen ruimte meer om bestanden te laten wachten. Verbind eerst met je cloud.");
    const op = nuNummer(), map = naar.searchParams.get("map"), album = naar.searchParams.get("album");
    await table("queue", "put", { id: crypto.randomUUID(), wie: wieVan(c), status: "pending", created: op, versies: [op], url: naar.pathname, soort: "upload", op: "maak", omgeving: omgeving ?? null, doel: foto ? "photos" : "bestanden", item: String(-op), naam: file.name, map: map ? Number(map) : null, album: album ? Number(album) : null, grootte: file.size, type: file.type, gewijzigd: file.lastModified, blob: file });
  });
  await notify(); if (self.registration.sync) await self.registration.sync.register("eigen-edits").catch(() => {});
}
/** Eén bestand naar je cloud. Stond het er al, dan ziet je cloud dat aan de inhoud: dubbel komt het niet. */
async function stuurBestand(r) {
  const nummers = (await vertaling()).id, map = r.map === null ? null : nummers[`bestanden:${r.map}`] ?? r.map;
  if (map !== null && tijdelijk(map)) { await bewaarRij({ ...r, status: "failed", error: "Dit hoort bij iets wat niet kon worden bijgewerkt." }); return "blijf"; }
  const body = new FormData(); body.append("lastModified", String(r.gewijzigd)); body.append("file", await inhoudVan(r), r.naam);
  await bewaarRij({ ...r, bezig: true });
  let a; try { a = await fetch(r.url + (map !== null ? `?map=${map}` : r.album ? `?album=${r.album}` : ""), { method: "POST", headers: omgevingKop(r), body, credentials: "same-origin", signal: AbortSignal.timeout(30 * 60_000) }); } finally { await bewaarRij({ ...r, bezig: undefined }); }
  if (a.status === 401) { await nietIn(a); throw new Error("Log opnieuw in."); }
  const uit = await a.json().catch(() => null), een = Array.isArray(uit) ? uit[0] : null;
  if (!uit?.uncertain && (storing(a) || a.status === 429 || !uit)) { await zetWeg(!vanCloud(a)); return "stop"; }
  if (uit.uncertain || a.ok && een?.id) {
    if (een?.id) await onthoudNummer("id", `${r.doel}:${r.item}`, een.id);
    await opBeurt(() => table("queue", "delete", r.id)); return "klaar";
  }
  await bewaarRij({ ...r, status: "failed", error: een?.fout ?? een?.error ?? uit.error ?? "Uploaden lukte niet" }); return "blijf";
}

// ───────── Bijwerken ─────────
const haal = async (pad) => {
  const r = await fetch(pad, { cache: "no-store", credentials: "same-origin", signal: AbortSignal.timeout(20_000) });
  if (r.status === 401) { await nietIn(r); throw new Error("Log opnieuw in."); }
  if (r.status === 404) return null; if (!r.ok) throw new Error("Je cloud is nog niet bereikbaar."); return r.json();
};
const inCloud = async (soort, id) => { const x = soort === "contacts" || soort in PLEK ? (await haal(PADEN[soort])).find((r) => String(r.id) === String(id)) ?? null : await haal(`${PADEN[soort]}/${id}`); return x?.weg ? null : x; };
const reeksPad = (id) => [PADEN.events, id, "reeks"].join("/");
const NIETS = { niets: true };
/** Het verzoek voor deze wijziging zoals je cloud er nu uitziet; NIETS als er niets te doen is, of { botsing } als jij moet kiezen. */
async function verzoek(r, id) {
  const pad = `${PADEN[r.soort]}/${id}`, zoek = new URL(r.url, self.location.origin).search;
  if (r.soort === "post") return { method: "POST", url: r.url, body: r.body };
  if (r.soort === "concept") {
    const versie = r.versie === null ? null : (await vertaling()).versie[`concept:${id}:${r.versie}`] ?? r.versie;
    return r.op === "zet" ? { method: "PUT", url: `/api/mail/drafts/${id}`, body: r.body, headers: versie ? { "if-match": `"draft-${id}-${versie}"` } : { "if-none-match": "*" } } : { method: "DELETE", url: `/api/mail/drafts/${id}` };
  }
  if (r.soort === "mail") return { method: "PATCH", url: r.url, body: Object.fromEntries(Object.entries(r.velden).map(([k, v]) => [k, k.startsWith("is_") ? !!v : v])), wegMag: true };
  if (WIJST[r.soort]) {
    // Staat het in iets wat je ook hier maakte, dan heeft dat intussen een echt nummer.
    const [veld, plek] = WIJST[r.soort], { id: nummers } = await vertaling(), echt = (o) => (o?.[veld] ? { ...o, [veld]: nummers[`${plek}:${o[veld]}`] ?? o[veld] } : o);
    r = { ...r, velden: echt(r.velden), basis: echt(r.basis) }; if (wachtOp(r)) return { fout: "Dit hoort bij iets wat niet kon worden bijgewerkt." };
  }
  if (r.thuis) return { method: "POST", url: `/api/omgevingen/${r.thuis}/thuis`, body: { soort: PLEK[r.soort] } };
  if (r.soort === "bestanden" && r.op === "maak") return { method: "POST", url: "/api/bestanden/map", body: { naam: r.velden.naam, map: r.velden.map ?? null, ...(r.hergebruik ? { hergebruik: true } : {}), ...(r.hier ? { hier: true } : {}) } };
  if (r.van) {
    const reeksId = (await vertaling()).id[`events:${r.van.id}`] ?? r.van.id, nu = tijdelijk(reeksId) ? null : await inCloud("events", reeksId); if (!nu) return { botsing: { soort: "weg", velden: [] }, nu: null };
    // Wat jij niet wijzigde, neemt deze keer over van de reeks zoals die nu is.
    const van = r.van.basis, neem = (k) => (gelijk(r.velden[k], van[k]) ? nu[k] : r.velden[k]) ?? null;
    return { method: "POST", url: reeksPad(reeksId), headers: { "if-match": `"event-${reeksId}-${nu.updated ?? 0}"` }, body: {
      title: neem("title"), location: neem("location"), description: neem("description"), calendar_id: neem("calendar_id"), reminder_min: neem("reminder_min"), all_day: !!neem("all_day"), rrule: r.van.deel === "een" ? null : neem("rrule"),
      start: r.velden.start, end: r.velden.end, tz: r.tz ?? null, occurrence: r.van.keer, deel: r.van.deel } };
  }
  if (r.soort === "klok") {
    const nu = (await haal("/api/uren/klok"))?.loopt ?? null, zelfde = (nu?.begin ?? null) === r.basis.begin;
    if (r.op === "stop") return zelfde ? { method: "POST", url: "/api/uren/klok/stop", body: { weg: true } } : { fout: "De stopwatch is intussen ergens anders gestopt of opnieuw gestart." };
    return zelfde ? { method: "POST", url: "/api/uren/klok", body: r.body } : { fout: "De stopwatch is intussen ergens anders gestopt of opnieuw gestart." };
  }
  // Stopte iemand hem al ergens anders, dan staan deze uren er misschien al.
  if (r.naKlok && (await table("queue", "getAll")).some((x) => x.wie === r.wie && x.soort === "klok" && x.status === "failed" && x.created < r.created)) return { fout: "De stopwatch is ook ergens anders gestopt. Kijk of deze uren er al staan voordat je ze bijwerkt." };
  if (r.op === "maak") {
    const body = {}; for (const [k, v] of Object.entries(r.velden)) if (k.startsWith("details.")) body.details = { ...body.details, [k.slice(8)]: v }; else if (v !== null || !zonderNummer(r.soort)) body[k] = k === "all_day" ? !!v : v;
    if (r.soort === "notities") delete body.vast; return { method: "POST", url: PADEN[r.soort], body: { ...body, ...(r.tz ? { tz: r.tz } : {}) } };
  }
  if (r.op === "klaar") return { method: "POST", url: `${pad}/klaar`, body: { klaar: r.klaar, ...(r.datum !== undefined ? { datum: r.datum } : {}) }, wegMag: true };
  if (r.op === "terug") return { method: "POST", url: [pad, r.soort === "photos" ? "restore" : "terugzetten"].join("/"), body: {}, wegMag: true };
  const nu = await inCloud(r.soort, id), slot = nu && (r.soort === "events" ? { "if-match": `"event-${id}-${nu.updated ?? 0}"` } : r.soort === "contacts" ? { "if-match": `"contact-${id}-${nu.revision}"` } : {});
  const alle = [...VELDEN[r.soort].filter((k) => k !== "foto"), ...Object.keys(nu?.details ?? {}).map((k) => bijVeld(k))];
  if (r.op === "weg") {
    if (!nu) return NIETS;
    const anders = alle.filter((k) => !gelijk(lees(nu, k), lees(r.basis, k)) && (r.soort !== "notities" || k !== "vast") && (!r.keer || ["title", "start"].includes(k)));
    // Een taak of notitie gaat naar de prullenbak; een afspraak of contact is echt weg, dus dan eerst vragen.
    return anders.length && ["events", "contacts"].includes(r.soort) ? { botsing: { soort: "gewijzigd", velden: anders }, nu } : { method: "DELETE", url: pad + zoek, headers: slot, wegMag: true };
  }
  if (!nu) return { botsing: { soort: "weg", velden: Object.keys(r.velden) }, nu: null };
  // Schreef er intussen iemand anders in dezelfde notitie, dan komt de tekst van jullie allebei erin (shared/tekstverschil.js). Alleen dezelfde woorden vragen we na.
  if (r.soort === "notities") for (const k of ["titel", "tekst"]) if (k in r.velden && !gelijk(r.basis[k], nu[k])) { const samen = voegSamen(r.basis[k] ?? "", r.velden[k], nu[k]); if (samen !== null) r = { ...r, velden: { ...r.velden, [k]: samen }, basis: { ...r.basis, [k]: nu[k] } }; }
  const over = Object.keys(r.velden).filter((k) => k === "foto" || !gelijk(r.velden[k], lees(nu, k))), dubbel = over.filter((k) => k !== "foto" && !gelijk(lees(r.basis, k), lees(nu, k)));
  if (dubbel.length) return { botsing: { soort: "velden", velden: dubbel }, nu };
  if (!over.length) return { niets: true, nu };
  const velden = Object.fromEntries(over.map((k) => [k, ["all_day", "vast", "declarabel", "is_favorite"].includes(k) ? !!r.velden[k] : r.velden[k]]));
  if (r.soort === "contacts") {
    const na = zet(nu, velden); return { method: "PUT", url: pad, headers: slot, body: { name: na.name, email: na.email ?? "", phone: na.phone ?? "", details: na.details, revision: nu.revision, ...("foto" in velden ? { foto: velden.foto } : {}), ...("boek" in velden ? { boek: velden.boek } : {}) } };
  }
  if (r.soort === "uren" && ("klant" in velden || "project" in velden)) for (const k of ["klant", "project"]) velden[k] ??= zet(nu, r.velden)[k] ?? null; // horen bij elkaar
  if (r.reeks) {
    const na = zet(nu, velden), keer = r.reeks + nu.start - r.basis.start, start = keer + na.start - nu.start;
    return { method: "POST", url: reeksPad(id), headers: slot, body: { ...Object.fromEntries(["title", "location", "description", "calendar_id", "reminder_min", "rrule"].map((k) => [k, na[k] ?? null])), all_day: !!na.all_day, start, end: start + na.end - na.start, tz: r.tz ?? null, occurrence: keer, deel: "alles" } };
  }
  return { method: "PATCH", url: pad, headers: slot, body: { ...velden, ...(r.tz && r.soort !== "notities" ? { tz: r.tz } : {}), ...(r.soort === "notities" && ("titel" in velden || "tekst" in velden) ? { basis: nu.gewijzigd } : {}) } };
}
const bestaat = async (r) => !!(await table("queue", "get", r.id));
const bewaarRij = (r) => opBeurt(async () => { if (await bestaat(r)) await table("queue", "put", r); });

/** Eén wijziging bijwerken. "klaar" = weg uit de rij, "blijf" = jij moet iets kiezen, "stop" = de rest wacht ook. */
async function werkRijBij(r) {
  if (r.soort === "upload") return stuurBestand(r);
  for (let keer = 0; keer < 3; keer++) {
    const id = (await vertaling()).id[`${r.soort}:${r.item}`] ?? r.item;
    if (r.verstuurd) {
      // Kwam het vorige verzoek aan?
      const o = await haal(`/api/operations/${r.verstuurd.key}`);
      if (!o) r.verstuurd = undefined;
      else if (!o.status && Date.now() - r.verstuurd.op < 60_000) return "stop";
      else if (!o.status || o.status >= 500) {
        if (["maak"].includes(r.op)) { await bewaarRij({ ...r, status: "failed", onzeker: true, error: "We weten niet zeker of dit is aangekomen. Kijk of het in je cloud staat voordat je het opnieuw probeert." }); return "blijf"; }
        r.verstuurd = undefined;
      }
    }
    if (!r.verstuurd) {
      if (r.op !== "maak" && r.soort !== "concept" && tijdelijk(id)) { await bewaarRij({ ...r, status: "failed", error: "Dit hoort bij iets wat niet kon worden bijgewerkt." }); return "blijf"; }
      const v = await verzoek(r, id);
      if (v.fout) { await bewaarRij({ ...r, status: "failed", error: v.fout }); return "blijf"; }
      if (v.niets) { if (v.nu) await versiesBekend(r, id, v.nu); await opBeurt(() => table("queue", "delete", r.id)); return "klaar"; }
      if (v.botsing) { await bewaarRij({ ...r, status: "botsing", botsing: { ...v.botsing, cloud: v.nu } }); return "blijf"; }
      const key = crypto.randomUUID(), tekst = v.body === undefined ? "" : JSON.stringify(v.body);
      // Vastleggen vóór het weggaat. Wijzigde je het net nog, dan telt die nieuwere versie.
      const verstuurd = { op: Date.now(), key, url: v.url, method: v.method, wegMag: !!v.wegMag, headers: { ...v.headers, ...(tekst || v.method !== "DELETE" ? { "content-type": "application/json" } : {}), "idempotency-key": key, ...omgevingKop(r) }, body: tekst };
      const vast = await opBeurt(async () => { const nu = await table("queue", "get", r.id); if (!nu) return null; if (nu.versies.at(-1) !== r.versies.at(-1) || !gelijk(nu.velden, r.velden)) return nu; const met = { ...nu, verstuurd, status: "pending" }; await table("queue", "put", met); return met; });
      if (!vast) return "klaar"; r = vast; if (r.verstuurd !== verstuurd && r.verstuurd?.key !== key) continue;
    }
    const a = await verstuur(r.verstuurd, r.soort === "post" || r.soort === "concept" ? 180_000 : 30_000);
    if (a.status === 401) { await nietIn(a); throw new Error("Log opnieuw in."); }
    if (a.ok || a.status === 404 && r.verstuurd.wegMag) {
      const uit = a.ok ? await a.json().catch(() => ({})) : {};
      if (r.op === "maak" && r.soort !== "post") await onthoudNummer("id", `${r.soort}:${r.item}`, uit.id);
      if (a.ok && r.op !== "weg") await versiesBekend(r, uit.id ?? id, uit);
      if (a.ok && r.van?.deel === "volgend") await reeksKorter(r, uit.id);
      await opBeurt(() => table("queue", "delete", r.id)); return "klaar";
    }
    if (a.status >= 500 || a.status === 429) { await zetWeg(!vanCloud(a)); return "stop"; }
    if ([409, 412, 428].includes(a.status) && keer < 2 && r.soort !== "concept" && r.soort !== "post") { r = { ...r, verstuurd: undefined }; await bewaarRij(r); continue; } // net gewijzigd: opnieuw vergelijken
    await bewaarRij({ ...r, verstuurd: undefined, status: "failed", error: (await a.json().catch(() => ({}))).error ?? `HTTP ${a.status}` }); return "blijf";
  }
  return "stop";
}
/** De reeks stopt nu eerder, en dat deed je zelf: wat er nog op die reeks wacht, mag dat niet voor een wijziging van een ander aanzien. */
async function reeksKorter(r, nieuw) {
  const id = (await vertaling()).id[`events:${r.van.id}`] ?? r.van.id, nu = Number(nieuw) === Number(id) ? null : await inCloud("events", id).catch(() => null); if (!nu) return;
  await opBeurt(async () => { for (const x of await table("queue", "getAll")) if (x.wie === r.wie && x.soort === "events" && x.item === r.van.id && x.basis && !x.verstuurd) await table("queue", "put", { ...x, basis: { ...x.basis, rrule: nu.rrule } }); });
}
/** Een open scherm kent nog de versie van dit toestel; onthoud welke dat in je cloud werd. */
async function versiesBekend(r, id, uit) {
  if (["mail", "post", "uren", "klok", "bestanden", "photos"].includes(r.soort) || r.soort in PLEK) return;
  let naar = r.soort === "contacts" ? uit.revision ?? 1 : r.soort === "notities" ? uit.gewijzigd : uit.updated;
  if (naar === undefined && r.soort === "events") naar = (await haal(`${PADEN.events}/${id}`).catch(() => null))?.updated;
  if (naar === undefined) return;
  for (const v of [...r.versies.slice(-20), ...(r.soort === "concept" ? ["laatst"] : [])]) await onthoudNummer("versie", `${r.soort}:${id}:${v}`, naar);
}

let bezigBij;
function werkBij() {
  return bezigBij ??= (async () => {
    if (!(await table("queue", "getAll")).length) return;
    const user = await session(), wie = `${user.cloudInstance ?? "legacy"}:${user.id}`, vast = new Set(); let gedaan = 0;
    for (;;) {
      const rijen = (await table("queue", "getAll")).filter((r) => r.soort).sort((a, b) => a.created - b.created);
      for (const r of rijen) { if (r.wie !== wie) await table("queue", "delete", r.id); else if (r.status !== "pending") vast.add(`${r.soort}:${r.item}`); } // van een ander account: nooit onder jouw naam versturen
      const r = rijen.find((x) => x.wie === wie && !vast.has(`${x.soort}:${x.item}`) && !(x.van && vast.has(`events:${x.van.id}`)) && !vast.has(wachtOp(x))); if (!r) break;
      const uit = await werkRijBij(r); if (uit === "stop") break;
      if (uit === "blijf") vast.add(`${r.soort}:${r.item}`); else gedaan++;
    }
    if (gedaan) for (const client of await self.clients.matchAll()) client.postMessage({ type: "bijgewerkt" });
  })().finally(async () => { bezigBij = undefined; await notify(); });
}

// ───────── Wat jij erover te zeggen hebt (scherm Offline) ─────────
/** De wachtrij in gewone gegevens voor het scherm. */
async function wachtlijst(c) {
  const rijen = await wachtend(c);
  return rijen.filter((r) => !r.stil).map((r) => {
    const nu = r.soort in NAAM ? stapel([r]).nu : null, cloud = r.botsing?.cloud;
    return { id: r.id, soort: r.soort, ...(r.doel ? { doel: r.doel } : {}), op: r.van ? "wijzig" : r.op, status: r.status, error: r.error, onzeker: !!r.onzeker, created: r.created, naam: r.soort in NAAM ? nu?.[NAAM[r.soort]] || cloud?.[NAAM[r.soort]] || "" : r.soort === "upload" ? r.naam : r.soort === "klok" ? r.body?.tekst ?? "" : r.soort === "mail" ? r.basis?.subject ?? "" : r.body?.subject ?? "",
      ...(r.botsing ? { botsing: { soort: r.botsing.soort, velden: r.botsing.velden.map((k) => ({ veld: k, mijn: r.op === "weg" ? null : lees(nu, k) ?? null, cloud: lees(cloud, k) ?? null })) } } : {}) };
  });
}
/** Een botsing of mislukte wijziging: "mijn", "cloud", "allebei" of "opnieuw". */
async function kies(id, keuze) {
  await opBeurt(async () => {
    const r = await table("queue", "get", id); if (!r) return;
    const samen = (await table("queue", "getAll")).filter((x) => x.wie === r.wie && x.soort === r.soort && x.item === r.item).sort((a, b) => a.created - b.created), schoon = { ...r, status: "pending", botsing: undefined, error: undefined, onzeker: undefined, verstuurd: undefined };
    if (keuze === "opnieuw") return table("queue", "put", schoon);
    if (keuze === "cloud") { for (const x of samen) await table("queue", "delete", x.id); if (r.soort in PLEK && tijdelijk(r.item)) await maakLos(await table("queue", "getAll"), r.soort, r.item); return; }
    if (keuze === "mijn" && r.botsing?.cloud) return table("queue", "put", { ...schoon, basis: r.botsing.cloud, ...(r.reeks ? { reeks: r.reeks + r.botsing.cloud.start - r.basis.start } : {}) });
    // Allebei, of het is in je cloud weg: jouw versie komt er als nieuw bij, met alles wat je er daarna nog aan deed.
    const nu = stapel(samen.filter((x) => x.op !== "weg")).nu, velden = {};
    for (const k of [...VELDEN[r.soort], ...Object.keys(nu.details ?? {}).map((x) => bijVeld(x))]) { const v = lees(nu, k); if (!["foto", "voor", "stand", "bron"].includes(k) && v !== undefined) velden[k] = v; }
    if (keuze === "allebei") velden[NAAM[r.soort]] = `${velden[NAAM[r.soort]] || "Notitie"} (kopie)`;
    for (const x of samen) await table("queue", "delete", x.id);
    const op = nuNummer(); await table("queue", "put", { ...schoon, id: crypto.randomUUID(), op: "maak", velden, basis: undefined, van: undefined, reeks: undefined, item: zonderNummer(r.soort) ? `wacht-${op}` : String(-op), created: op, versies: [op] });
  });
  await notify(); void werkBij().catch(() => {});
}
