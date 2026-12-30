/*
 * Zoeken zonder verbinding. De server plakt dit bestand achter sw.js en sw-wachtrij.js (src/webschil.ts) en het gebruikt hun functies.
 *
 * Zoekt in wat er op dit toestel staat (mail die klaarstaat, agenda, taken, notities, contacten, mappen, foto's, klanten, je leeslijst en
 * alle instellingen), met wat je hier net maakte of wijzigde erbij, en geeft hetzelfde antwoord als /api/zoeken (src/zoeken.ts). Zo
 * hoeft het zoekscherm van niets te weten. Een nieuw onderdeel: een regel in ZOEK.
 *
 * De lijst waarin gezocht wordt staat alleen in het geheugen van de browser, nooit apart op het toestel. Hij wordt opnieuw gemaakt als
 * er iets bij kwam of veranderde.
 */
/** De enige plek waar dit bestand leest wat er bewaard is. Alles staat op slot en komt hier open uit (sw-slot.js). */
const zoekKast = (c) => kast(c), leesKast = () => vakVan(PRIVATE + "later-lezen");
/** Hoe lang we op je cloud wachten. Foto's zoeken op wat erop staat mag even duren: dan moet er misschien nog iets op gang komen. */
const zoekGeduld = (request) => (cloudWeg ? 500 : new URL(request.url).searchParams.get("soort") === "fotos" ? 30_000 : GEDULD);
const MAX_TEKST = 10_000;

const plat = (s) => String(s ?? "").replace(/[^\x00-\x7f]+/g, (d) => d.normalize("NFD").replace(/\p{M}/gu, "")).toLowerCase();
/** Een telefoonnummer zonder streepjes, haakjes en punten; elk ander woord blijft zoals het is. */
const kaalNummer = (w) => (/^[\d+()./-]{5,}$/.test(w) ? w.replace(/[^\d+]/g, "") || w : w);
/** Alle tekst in een kaartje, een regel per stukje; van een nummer ook de kale versie. */
const regelsUit = (v) => (typeof v === "string" ? v.split("\n") : Array.isArray(v) ? v.flatMap(regelsUit) : v && typeof v === "object" ? (v.straat !== undefined || v.plaats !== undefined ? [Object.entries(v).filter(([k, x]) => k !== "soort" && typeof x === "string").map(([, x]) => x).join(" ")] : regelsUit(v.waarde ?? Object.values(v))) : []).filter(Boolean);
const TEKENS = { nbsp: " ", amp: "&", apos: "'", quot: "\"", lt: "<", gt: ">" };
/** Alleen de tekst van een opgemaakte mail. Elk teken (&amp;, &#39;) wordt één keer omgezet: `&amp;#39;` is de tekst `&#39;`. */
const zonderOpmaak = (html) => html.replace(/<(style|script|head)\b[\s\S]*?<\/\1\b[^>]*>/gi, " ").replace(/<[^>]*>/g, " ")
  .replace(/&(?:#(\d{1,6})|#x([\da-f]{1,5})|([a-z]+));/gi, (heel, nr, hex, naam) => (naam ? TEKENS[naam.toLowerCase()] ?? heel : String.fromCodePoint(nr ? Number(nr) : parseInt(hex, 16))));
/** Een stukje tekst rond het gezochte woord, voor onder een resultaat. Het woord staat vooraan, want op een telefoon past er maar een halve regel. */
function rondom(tekst, woord) {
  const heel = tekst.replace(/\s+/g, " ").trim(), i = plat(heel).indexOf(woord), van = i < 20 ? 0 : heel.lastIndexOf(" ", heel.lastIndexOf(" ", i) - 1) + 1;
  return `${van ? "…" : ""}${heel.slice(van, van + 160)}`;
}
const middag = (dag) => { const [y, m, d] = dag.split("-").map(Number); return new Date(y, m - 1, d, 12).getTime(); };

/** Wat er van deze adressen bewaard is, het nieuwste eerst. */
const uitVak = (vak, past) => vak.filter((x) => (typeof past === "string" ? x.url.pathname === past : past.test(x.url.pathname))).sort((a, b) => b.op - a.op);
/** Alle regels uit bewaarde lijsten. De nieuwste telt; na een lijst die alles bevat (`heel`) hoeft er niet verder gekeken te worden. */
function regelsVan(lijsten, heel = () => false) {
  const uit = new Map();
  for (const { url, data } of lijsten) { for (const x of Array.isArray(data) ? data : data.items) if (!uit.has(String(x.id))) uit.set(String(x.id), x); if (heel(url.searchParams, data)) break; }
  return uit;
}
/** Met wat je hier wijzigde, wat erbij kwam en zonder wat je weggooide. */
function metWacht(rijen, wacht, soort) {
  for (const s of stapels(wacht, soort)) if (s.weg) rijen.delete(s.id); else if (!s.alleenKeren) rijen.set(s.id, { ...rijen.get(s.id), ...s.nu, id: rijen.get(s.id)?.id ?? (Number(s.id) || s.id) });
  return [...rijen.values()];
}
const leegVan = (p, ...namen) => !namen.some((k) => p.get(k));

/**
 * Per onderdeel: `haal` geeft alles wat er staat, met `t` = de tekst waarin gezocht wordt en `plek` = waar het hoort (omgevingen.js).
 * `nu` rekent uit wat van dit moment afhangt. `maak` maakt van wat gevonden is een resultaat, zoals src/zoeken.ts dat doet; `volgorde` sorteert.
 */
const ZOEK = [
  { soort: "contacten", titel: "Contacten", icoon: "contacten",
    haal: ({ vak, wacht }) => metWacht(regelsVan(uitVak(vak, "/api/contacts").slice(0, 1)), wacht, "contacts").map((x) => {
      const regels = regelsUit([x.name, x.email, x.phone, x.details]);
      return { x, regels, t: regels.map((r) => { const los = r.replace(/[^\d+]/g, ""); return los.length > 4 && los !== r ? `${r} ${los}` : r; }).join("\n"), plek: ["adresboek", x.boek ?? 0] };
    }),
    volgorde: (a, b) => a.x.name.localeCompare(b.x.name, "nl"),
    maak: ({ x, regels }, woorden) => {
      const sub = [x.email, x.phone].filter(Boolean).join(" · "), buiten = woorden.find((w) => !plat(`${x.name} ${sub}`).includes(w)), regel = buiten && regels.find((r) => plat(r).includes(buiten) || r.replace(/[^\d+]/g, "").includes(kaalNummer(buiten)));
      return { id: x.id, titel: x.name, sub, ...(regel ? { tekst: regel.slice(0, 160) } : {}) };
    } },
  { soort: "mail", titel: "Mail", icoon: "mail",
    haal: ({ vak, wacht }) => {
      const rijen = regelsVan(uitVak(vak, "/api/mail/messages")), heel = new Map(uitVak(vak, /^\/api\/mail\/messages\/\d+$/).reverse().map(({ data }) => [String(data.id), data]));
      for (const [id, m] of heel) if (!rijen.has(id)) rijen.set(id, m);
      return metWacht(rijen, wacht, "mail").filter((m) => m.date && !["trash", "spam"].includes(m.folder)).map((m) => {
        const h = heel.get(String(m.id)), tekst = (h?.body_text || zonderOpmaak(h?.body_html ?? "") || m.snippet || "").slice(0, MAX_TEKST), aan = JSON.parse(m.to_addrs || "[]").map((a) => a.name || a.address).join(", ");
        const x = { id: m.id, onderwerp: m.subject, van: m.from_name || m.from_addr || "", aan, map: m.folder, begin: m.snippet ?? "", op: m.date };
        return { x, tekst, t: [m.subject, m.from_name, m.from_addr, m.to_addrs, h?.cc_addrs, ...(h?.attachments ?? []).map((a) => a.filename), tekst].join(" "), plek: m.omgeving ? ["gesprek", 0, m] : ["postvak", m.postvak] };
      });
    },
    volgorde: (a, b) => b.x.op - a.x.op || b.x.id - a.x.id,
    maak: ({ x, tekst }, woorden) => {
      const buiten = woorden.find((w) => !plat(`${x.onderwerp} ${x.van} ${x.aan} ${x.begin}`).includes(w) && plat(tekst).includes(w));
      return { id: x.id, titel: x.onderwerp || "(geen onderwerp)", sub: x.map === "sent" ? `Aan ${x.aan}` : x.van, tekst: buiten ? rondom(tekst, buiten) : x.begin, datum: x.op };
    } },
  { soort: "agenda", titel: "Agenda", icoon: "agenda",
    haal: ({ vak, wacht }) => {
      // Van elk moment telt wat er het laatst over is opgehaald: een afspraak die daar niet meer bij staat, is er niet meer.
      const gezien = [], keren = new Map();
      for (const { url, data } of uitVak(vak, "/api/events")) {
        const p = url.searchParams, van = Number(p.get("from")), tot = Number(p.get("to")); if (p.get("q")) continue;
        for (const e of data) if (!gezien.some(([a, b]) => e.occurrence_start >= a && e.occurrence_start < b) && !keren.has(`${e.id}/${e.occurrence_start}`)) keren.set(`${e.id}/${e.occurrence_start}`, e);
        gezien.push([van, tot]);
      }
      const per = new Map(); for (const e of overAgenda(new URL("/api/events?from=0&to=9000000000000000", self.location.origin), [...keren.values()], stapels(wacht, "events"))) per.set(e.id, [...(per.get(e.id) ?? []), e]);
      const agendas = new Map((uitVak(vak, "/api/calendars")[0]?.data ?? []).map((a) => [a.id, a]));
      return [...per.values()].map((alle) => ({ x: alle[0], van: agendas.get(alle[0].calendar_id)?.ownerName ? agendas.get(alle[0].calendar_id).name : "", keren: alle.map((e) => [e.occurrence_start, e.occurrence_end]), t: [alle[0].title, alle[0].location, alle[0].description].join(" "), plek: ["agenda", alle[0].calendar_id] }));
    },
    // Eerst wat nog komt (dichtstbij bovenaan), dan wat geweest is (laatste bovenaan). Van een herhaling de eerstvolgende keer.
    nu: (r) => { const nu = Date.now(), komt = r.keren.find(([, eind]) => eind > nu); return { ...r, komt: !!komt, datum: (komt ?? r.keren.at(-1))[0] }; },
    volgorde: (a, b) => Number(b.komt) - Number(a.komt) || (a.komt ? a.datum - b.datum : b.datum - a.datum),
    maak: ({ x, van, datum }) => ({ id: x.id, titel: x.title, sub: [x.location, van].filter(Boolean).join(" · "), datum, heleDag: !!x.all_day, herhaalt: !!x.rrule }) },
  { soort: "taken", titel: "Taken", icoon: "taken",
    haal: ({ vak, wacht, nummers }) => {
      const alle = uitVak(vak, "/api/taken").filter(({ url }) => leegVan(url.searchParams, "prullenbak")), af = ({ url }) => !!url.searchParams.get("klaar"), lijsten = new Map(overPlekken("lijsten", uitVak(vak, "/api/taken/lijsten")[0]?.data ?? [], wacht, nummers).map((l) => [l.id, l.naam]));
      const open = regelsVan(alle.filter((x) => !af(x)), (p, d) => leegVan(p, "van", "tot", "lijst", "voor", "q", "vanaf", "omgeving") && d.items.length >= d.totaal); for (const [id, x] of regelsVan(alle.filter(af))) if (!open.has(id)) open.set(id, x);
      return metWacht(open, wacht, "taken").map((x) => { const lijst = x.lijst ? lijsten.get(x.lijst) ?? "" : ""; return { x, lijst, t: [x.titel, x.notitie, lijst].join(" "), plek: ["takenlijst", x.lijst] }; });
    },
    volgorde: (a, b) => Number(!!a.x.klaar) - Number(!!b.x.klaar) || (b.x.klaar ?? 0) - (a.x.klaar ?? 0) || vrij(a.x.datum, b.x.datum) || Math.abs(b.x.id) - Math.abs(a.x.id),
    maak: ({ x, lijst }) => ({ id: x.id, titel: x.titel, sub: [x.klaar ? "klaar" : "", lijst].filter(Boolean).join(" · "), datum: x.datum ? middag(x.datum) : null, naar: `#taken/${x.id}` }) },
  { soort: "notities", titel: "Notities", icoon: "notitie",
    haal: ({ vak, wacht }) => {
      const rijen = regelsVan(uitVak(vak, "/api/notities").filter(({ url }) => leegVan(url.searchParams, "prullenbak")), (p, d) => leegVan(p, "q", "vanaf", "omgeving") && d.items.length >= d.totaal);
      for (const { data } of uitVak(vak, /^\/api\/notities\/\d+$/)) { const r = rijen.get(String(data.id)); if (r && r.tekst === undefined && !data.weg) rijen.set(String(data.id), { ...r, tekst: data.tekst }); }
      return metWacht(rijen, wacht, "notities").filter((x) => !x.weg).map((x) => { const tekst = x.tekst ?? x.begin ?? ""; return { x: { id: x.id, titel: x.titel, op: x.gewijzigd }, tekst, t: `${x.titel} ${tekst}`, plek: ["notitie", x.id, { omgeving: x.omgeving }] }; });
    },
    volgorde: (a, b) => b.x.op - a.x.op,
    maak: ({ x, tekst }, woorden) => { const kort = tekst.replace(/\s+/g, " ").trim(), w = woorden.find((v) => !plat(x.titel).includes(v)); return { id: x.id, titel: x.titel || kort.slice(0, 80) || "Notitie zonder titel", tekst: x.titel ? (w ? rondom(tekst, w) : kort.slice(0, 160)) : "", datum: x.op, naar: `#notities/${x.id}` }; } },
  { soort: "bestanden", titel: "Bestanden", icoon: "map",
    haal: ({ vak, wacht, bewaard }) => {
      const mappen = uitVak(vak, "/api/bestanden").filter(({ url }) => leegVan(url.searchParams, "prullenbak", "q")), namen = new Map(), rijen = new Map();
      for (const { data } of mappen) { let boven = null; for (const m of data.pad ?? []) { if (!namen.has(m.id)) namen.set(m.id, { naam: m.name, boven }); boven = m.id; } }
      // Een map die je openslaat zegt precies wat erin zit; een bestand dat verplaatst is staat dus alleen in de nieuwste.
      for (const { url, data } of mappen) for (const f of data.items) if (!rijen.has(String(f.id))) rijen.set(String(f.id), { ...f, map: Number(url.searchParams.get("map")) || null });
      for (const { data } of uitVak(vak, "/api/bestanden/gedeeld").slice(0, 1)) for (const f of data.items) if (!rijen.has(String(f.id))) rijen.set(String(f.id), { ...f, map: null, los: true, gedeeld: true });
      for (const f of bewaard) if (!rijen.has(String(f.id))) rijen.set(String(f.id), { ...f, isMap: false, map: null });
      for (const r of wacht) if (r.soort === "upload" && r.doel === "bestanden") rijen.set(r.item, alsBestand(r));
      const alle = metWacht(rijen, wacht, "bestanden"); for (const f of alle) if (f.isMap) namen.set(f.id, { naam: f.naam, boven: f.map, omgeving: f.omgeving });
      return alle.filter((f) => !f.weg).map((f) => {
        const pad = []; let top = f; for (let m = namen.get(f.map), n = 0; m && n < 50; m = namen.get(m.boven), n++) { pad.unshift(m.naam); top = m; }
        return { x: f, pad: pad.join(" / "), t: f.naam, plek: ["bestand", f.id, { omgeving: top.omgeving }] };
      });
    },
    volgorde: (a, b) => Number(!!b.x.isMap) - Number(!!a.x.isMap) || b.x.gewijzigd - a.x.gewijzigd,
    maak: ({ x, pad }) => ({ ...x, titel: x.naam, sub: [pad ? `in ${pad}` : "", x.eigenaar ? `van ${x.eigenaar}` : ""].filter(Boolean).join(" · "), datum: x.isMap ? null : x.gewijzigd }) },
  { soort: "fotos", titel: "Foto's", icoon: "foto",
    haal: ({ vak, wacht, thumbs }) => metWacht(regelsVan(uitVak(vak, "/api/photos").filter(({ url }) => leegVan(url.searchParams, "trash"))), wacht, "photos").filter((x) => x.filename)
      .map((x) => ({ x: { ...x, has_thumb: thumbs.has(`/api/photos/${x.id}/thumb${x.bewerkt ? `?v=${x.bewerkt}` : ""}`) }, t: [x.filename, x.description, x.camera].join(" "), plek: ["foto", x.id, x] })),
    volgorde: (a, b) => b.x.taken_at - a.x.taken_at || b.x.id - a.x.id,
    maak: ({ x }) => ({ ...x, titel: x.description || x.filename, datum: x.taken_at }) },
  { soort: "instellingen", titel: "In de app", icoon: "weergave" },
  { soort: "later-lezen", titel: "Later lezen", icoon: "bladwijzer",
    haal: ({ later }) => later.map((x) => ({ x, t: [x.titel, x.site, x.map, x.uitleg, ...(x.tekst ?? []).map((b) => b.t)].join(" ").slice(0, 5 * MAX_TEKST) })),
    volgorde: (a, b) => b.x.datum - a.x.datum,
    maak: ({ x }, woorden) => { const w = woorden.find((v) => !plat(`${x.titel} ${x.site}`).includes(v)), blok = w && (x.tekst ?? []).find((b) => plat(b.t).includes(w)); return { id: x.id, titel: x.titel, sub: [x.site, x.map].filter(Boolean).join(" · "), datum: x.datum, naar: `#deel/later-lezen/p${x.id}`, ...(blok ? { tekst: rondom(blok.t, w) } : {}) }; } },
  { soort: "chat", titel: "Chat", icoon: "gesprek",
    haal: ({ vak }) => {
      const uit = new Map(); // het nieuwste telt: wat intussen weggehaald is, vind je hier ook niet meer
      for (const { data: { gesprek: g, berichten, namen } } of uitVak(vak, /^\/api\/chat\/\d+$/)) for (const b of berichten) if (!uit.has(`${g.id}-${b.nr}`)) uit.set(`${g.id}-${b.nr}`, { g, b, van: [...namen, ...g.mensen].find((m) => m.id === b.van)?.naam ?? "" });
      return [...uit.values()].filter(({ b }) => !b.wat && !b.weg).map((x) => { const mee = (x.b.bijlagen ?? []).map((f) => f.naam).join(", "); return { ...x, tekst: x.b.tekst || mee, t: `${x.b.tekst} ${mee}` }; });
    },
    volgorde: (a, b) => b.b.op - a.b.op,
    maak: ({ g, b, van, tekst }, woorden) => ({ id: `${g.id}-${b.nr}`, titel: rondom(tekst, woorden[0]), sub: [van, g.soort === "mens" ? "" : g.naam].filter(Boolean).join(" · "), datum: b.op, naar: `#deel/chat/${g.id}/${b.nr}` }) },
  { soort: "wiki", titel: "Wiki", icoon: "wiki",
    haal: ({ vak }) => {
      const uit = new Map(), er = new Set(uitVak(vak, "/api/wiki").slice(0, 1).flatMap(({ data }) => data.ruimtes.map((r) => r.id)));
      // De nieuwste boom van een ruimte zegt welke pagina's er nog zijn; de tekst komt van de pagina zelf.
      for (const { data: r } of uitVak(vak, /^\/api\/wiki\/ruimtes\/\d+$/)) if (er.delete(r.id)) for (const p of r.paginas) uit.set(p.id, { x: p, ruimte: r.naam, tekst: "", t: p.titel, plek: ["wiki", r.id, { omgeving: r.omgeving }] });
      for (const { data: p } of uitVak(vak, /^\/api\/wiki\/paginas\/\d+$/)) { const e = uit.get(p.id); if (e && !e.tekst) { e.tekst = kaalWiki(p.tekst); e.t = [p.titel, ...p.labels, e.tekst].join(" "); } }
      return [...uit.values()];
    },
    volgorde: (a, b) => b.x.op - a.x.op,
    maak: ({ x, ruimte, tekst }, woorden) => { const w = woorden.find((v) => !plat(x.titel).includes(v)); return { id: x.id, titel: x.titel || "Pagina zonder titel", sub: ruimte, tekst: w ? rondom(tekst, w) : tekst.replace(/\s+/g, " ").trim().slice(0, 160), datum: x.op, naar: `#deel/wiki/${x.id}` }; } },
  { soort: "klanten", zakelijk: true, titel: "Klanten", icoon: "bedrijf",
    haal: ({ vak }) => [...regelsVan(uitVak(vak, "/api/klanten").slice(0, 1)).values()].map((x) => ({ x, zaak: x.bedrijf, t: [x.naam, ...(x.adressen ?? []), x.telefoon, x.plaats, x.kvk, x.btw, x.nummer, x.notitie].join(" ") })),
    volgorde: (a, b) => a.x.naam.localeCompare(b.x.naam, "nl"),
    maak: ({ x }) => ({ id: x.id, titel: x.naam, sub: [x.plaats, x.adressen?.[0]].filter(Boolean).join(" · "), naar: `#werk/klant/${x.id}` }) },
];

/** De tekst van een wikipagina zonder de tekens van de opmaak: goed genoeg om in te zoeken (de cloud doet het precies, web/shared/wikitekst.js). */
const kaalWiki = (t) => t.replace(/\[\[\S+ ([^\]]*)\]\]/g, "$1").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/^(?:> ?(?:\[[i!v]\] ?)?)?\s*(?:#{1,3} |- \[[x ]\] |[-|] ?|\d+\. )?/gm, "").replace(/__|~~|[*`\\]/g, "");

/** Alles wat er staat, klaar om in te zoeken. Alleen in het geheugen, en opnieuw als er iets veranderde. */
let zoeklijst = { merk: "" };
const vergeetZoeklijst = () => { zoeklijst = { merk: "" }; };
async function alles(c, vers) {
  const kast = await zoekKast(c), sleutels = await kast.keys(), wacht = vers ? await wachtend(c) : [], bewaard = await kept(), merk = JSON.stringify([c.identity, vers, sleutels.length, bewaardTeller, bewaard.map((f) => f.id), wacht.map((r) => [r.id, r.status, r.velden, r.naam, r.map])]);
  if (zoeklijst.merk === merk) return zoeklijst;
  const nodig = /^\/api\/(contacts|adresboeken|events|calendars|taken(\/lijsten)?|notities(\/\d+)?|mail\/messages(\/\d+)?|bestanden(\/gedeeld)?|photos|klanten|chat\/\d+|wiki(\/(ruimtes|paginas)\/\d+)?|zoeken\/wijzer)$/, vak = [], later = [];
  // Na een week zonder je cloud is wat je bekeek niet meer te lezen; wat je zelf offline bewaarde wel.
  if (vers) for (const sleutel of sleutels) { const url = new URL(sleutel.url); if (!nodig.test(url.pathname)) continue; const r = await kast.match(sleutel); if (r) vak.push({ url, op: Number(r.headers.get("X-Eigen-Cached-At")), data: await r.json() }); }
  if (await caches.has(PRIVATE + "later-lezen")) { const lees = await leesKast(); for (const sleutel of await lees.keys()) if (/^\/later-lezen-bewaard\/\d+$/.test(new URL(sleutel.url).pathname)) later.push(await (await lees.match(sleutel)).json()); }
  const bron = { vak, wacht, bewaard, later, nummers: (await vertaling()).id, thumbs: new Set(sleutels.map((s) => { const u = new URL(s.url); return u.pathname + u.search; }).filter((p) => p.includes("/thumb"))) }, delen = {};
  for (const { soort, haal: doe } of ZOEK) if (doe) try { delen[soort] = doe(bron).map((r) => ({ ...r, t: plat(r.t) })); } catch (e) { console.error(`zoeken in ${soort}:`, e.message); }
  const wijzer = uitVak(vak, "/api/zoeken/wijzer")[0]?.data; if (wijzer) wijzer.items = wijzer.items.map((x) => ({ ...x, p: [plat(x.titel), x.woorden, plat(x.sub), plat(x.tekst)] }));
  return (zoeklijst = { merk, delen, wijzer });
}

/** Schermen en instellingen: past de naam goed, dan staan ze bovenaan. Woorden die niets zeggen ("hoe", "waar") tellen niet mee. Klopt nergens
 * elk woord, dan (`ruim`) wat het dichtst in de buurt komt. Eenvoudiger dan in je cloud (src/wegwijzer), die ook vervoegingen kent. */
function zoekInApp(wijzer, woorden, ruim = false) {
  const stop = new Set(wijzer.stop), nuttig = woorden.filter((w) => !stop.has(w)), zoek = nuttig.length ? nuttig : woorden, raak = [];
  for (const x of wijzer.items) {
    const [titel, anders, sub, tekst] = x.p; let som = 0, sterk = false;
    for (const w of zoek) { const p = ` ${titel} `.includes(` ${w} `) ? 4 : ` ${titel}`.includes(` ${w}`) ? 3.8 : ` ${anders}`.includes(` ${w}`) ? 3.4 : titel.includes(w) ? 2.2 : sub.includes(w) ? 2 : tekst.includes(w) ? 1.3 : 0; if (!p && !ruim) { som = 0; break; } som += p; sterk ||= p >= 2; }
    if (som && (!ruim || sterk && som / zoek.length >= 1.3)) raak.push({ x, punten: som / zoek.length + { scherm: 0.5, kop: 0.35, hulp: 0.35, keuze: 0.2, knop: 0 }[x.soort] + (titel === zoek.join(" ") ? 0.8 : titel.startsWith(zoek.join(" ")) ? 0.4 : 0) });
  }
  if (!raak.length && !ruim && zoek.length > 1) return zoekInApp(wijzer, woorden, true);
  raak.sort((a, b) => b.punten - a.punten); if (ruim) raak.splice(5);
  return { totaal: raak.length, voorop: (raak[0]?.punten ?? 0) >= 4, items: raak.map(({ x: { p, woorden: _w, soort, ...x } }, i) => ({ id: i, ...x, ...(soort === "hulp" ? { icoon: "vraag" } : {}) })) };
}

/** Het antwoord op /api/zoeken uit wat hier staat; null als hier niets (meer) te lezen is. */
async function zoekHier(request, c) {
  const p = new URL(request.url).searchParams, vers = await online(c, MAX_AGE); if (!vers && !await online(c)) return null;
  const woorden = [...new Set(plat(p.get("q")).split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)))].slice(0, 10), alleen = p.get("soort"), aantal = Number(p.get("aantal") ?? 6), vanaf = alleen ? Number(p.get("vanaf") ?? 0) : 0;
  if (woorden.join("").length < 2) return json({ offline: true, groepen: [] });
  const { delen, wijzer } = await alles(c, vers), omg = await omgevingen(c), waar = omg?.lijst.length ? plekIn(omg) : null, hier = omg?.lijst.find((o) => o.id === Number(p.get("omgeving"))), groepen = [];
  for (const { soort, titel, icoon, zakelijk, nu, volgorde, maak } of ZOEK) {
    if (alleen && alleen !== soort || zakelijk && hier && hier.soort !== "bedrijf") continue;
    let uit = { totaal: 0, items: [] };
    if (soort === "instellingen") { if (wijzer) uit = zoekInApp(wijzer, woorden); uit.items = uit.items.slice(vanaf, vanaf + aantal); }
    else {
      let raak = (delen[soort] ?? []).filter((r) => woorden.every((w) => r.t.includes(w) || soort === "contacten" && r.t.includes(kaalNummer(w)))).map((r) => ({ ...r, omg: r.plek ? waar?.(...r.plek) : r.zaak }));
      if (hier) raak = raak.filter((r) => !r.plek && !r.zaak || r.omg === hier.id);
      if (nu) raak = raak.map(nu);
      uit = { totaal: raak.length, items: raak.sort(volgorde).slice(vanaf, vanaf + aantal).map((r) => ({ ...maak(r, woorden), ...(r.omg ? { omgeving: r.omg } : {}) })) };
    }
    if (uit.totaal || alleen) groepen.push({ soort, titel, icoon, ...uit });
  }
  return json({ offline: true, groepen: groepen.sort((a, b) => Number(!!b.voorop) - Number(!!a.voorop)).map(({ voorop, ...g }) => g) });
}
