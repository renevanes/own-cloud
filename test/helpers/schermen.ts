/**
 * Elk scherm van de cloud één keer opvragen: scripts/proef-schermen.ts (hoe lang duurt het) en test/hoofddraad.test.ts (hoeveel leest het van de schijf).
 * De adressen komen uit de server zelf, dus een nieuw scherm doet vanzelf mee. Wat een nummer nodig heeft, staat hier in de lijst eronder.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import dc from "node:diagnostics_channel";
import fs from "node:fs";
import type { Database } from "better-sqlite3";

const DAG = 864e5;
export type Adres = { url: string; vraag: Record<string, unknown> };
export type Vraag = { url: string; method?: string; headers?: Record<string, string>; payload?: string };

/** Onthoudt elk adres dat geen nummer nodig heeft. Roep dit aan vóór `buildApp()`. */
export function luister(): Adres[] {
  const adressen: Adres[] = [];
  dc.subscribe("fastify.initialization", (m) => (m as { fastify: { addHook: Function } }).fastify.addHook("onRoute", (r: { method: string | string[]; url: string; schema?: { querystring?: { properties?: object } } }) => {
    if ([r.method].flat().includes("GET") && !/[:*]/.test(r.url)) adressen.push({ url: r.url, vraag: { ...r.schema?.querystring?.properties } });
  }));
  return adressen;
}

export type Route = { method: string; url: string; schema?: { body?: object }; /** Wat er vóór het antwoord nog nee kan zeggen, zoals requireOwner. */ wacht: unknown[] };
/** Onthoudt elk adres, ook met een nummer en ook om iets te wijzigen. Roep dit aan vóór `buildApp()`. */
export function luisterAlles(): Route[] {
  const uit: Route[] = [];
  dc.subscribe("fastify.initialization", (m) => (m as { fastify: { addHook: Function } }).fastify.addHook("onRoute", (r: { method: string | string[]; url: string; schema?: { body?: object }; preHandler?: unknown }) => {
    for (const method of [r.method].flat()) uit.push({ method, url: r.url, schema: r.schema, wacht: [r.preHandler].flat() });
  }));
  return uit;
}

/** Hoort niet bij een scherm: haalt alles op in één bestand, gaat naar buiten, is openbaar, of blijft open staan (de open lijn). */
const OVERSLAAN = /^\/(?!api\/|ical)|^\/api\/lijn$|\/export\/download|\/terug$|\/start$|openapi|\.apk$|qr/;

/** Alle vragen voor een cloud die met grote-cloud.ts gevuld is. */
export function alleVragen(adressen: Adres[], { nu, agenda }: { nu: number; agenda: number }): Vraag[] {
  const dag = (n: number) => new Date(nu + n * DAG).toISOString().slice(0, 10);
  const VAST: Record<string, string> = { q: "factuur", dag: dag(0), van: dag(-30), tot: dag(30), from: String(nu - 30 * DAG), to: String(nu + 30 * DAG), jaar: String(new Date().getFullYear()), kwartaal: "3", vandaag: dag(0), tz: "Europe/Amsterdam", duur: "60", gebied: "4,50,6,53", lat: "52", lon: "5", adres: "afzender1@elders1.test", in: "Map 1" };
  const xml = { depth: "1", "content-type": "application/xml" }, haal = (soort: string, namen: string[]) => `<x:${soort}-multiget xmlns:D="DAV:" xmlns:x="urn:ietf:params:xml:ns:${soort === "calendar" ? "caldav" : "carddav"}"><D:prop><D:getetag/></D:prop>${namen.map((n) => `<D:href>${n}</D:href>`).join("")}</x:${soort}-multiget>`;
  const EXTRA: Vraag[] = [
    ...["/api/mail/messages?folder=inbox&limit=50", `/api/mail/messages?folder=archive&limit=50&before=${nu - 300 * DAG}`, "/api/mail/messages?q=factuur", "/api/mail/messages?q=onderwerp:ideeen", "/api/mail/messages?q=van:bestaatniet", `/api/events?from=${nu - 180 * DAG}&to=${nu + 180 * DAG}&q=ideeen`, "/api/photos?q=ideeen", "/api/bestanden?q=ideeen", "/api/notities?q=ideeen", "/api/taken?q=ideeen", "/api/mail/messages?q=factuur%20vergadering&folder=inbox", "/api/mail/messages?label=Werk", "/api/mail/messages/500", "/api/photos?limit=200", "/api/photos?q=IMG_44",
      "/api/bestanden?map=3", "/api/taken?klaar=1", "/api/klanten/k3", "/api/klanten/k3/tijdlijn?tz=Europe%2FAmsterdam", "/api/facturen/open?klant=k3", `/api/events?from=${nu - 15 * DAG}&to=${nu + 15 * DAG}`, `/api/agenda/samen?mensen=1&van=${nu}&tot=${nu + 7 * DAG}`, `/api/agenda/samen/momenten?mensen=1&van=${nu}&tot=${nu + 7 * DAG}&duur=60`].map((url) => ({ url })),
    // Wat een telefoon of computer elk kwartier vraagt om agenda en contacten bij te houden.
    { url: "/dav/calendars/1/", method: "PROPFIND", headers: xml }, { url: `/dav/calendars/1/${agenda}/`, method: "PROPFIND", headers: xml },
    { url: "/dav/addressbooks/1/", method: "PROPFIND", headers: xml }, { url: "/dav/addressbooks/1/contacts/", method: "PROPFIND", headers: xml },
    { url: `/dav/calendars/1/${agenda}/`, method: "REPORT", headers: xml, payload: haal("calendar", Array.from({ length: 50 }, (_, i) => `/dav/calendars/1/${agenda}/e${i}.ics`)) },
    { url: "/dav/addressbooks/1/contacts/", method: "REPORT", headers: xml, payload: haal("addressbook", Array.from({ length: 50 }, (_, i) => `/dav/addressbooks/1/contacts/c${i}.vcf`)) },
    { url: `/dav/calendars/1/${agenda}/nieuw.ics`, method: "PUT", headers: { "content-type": "text/calendar" }, payload: "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:nieuw\r\nDTSTART:20270101T100000Z\r\nDTEND:20270101T110000Z\r\nSUMMARY:Nieuw\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n" },
  ];
  return [...adressen.filter((a) => !OVERSLAAN.test(a.url)).map(({ url, vraag }) => { const p = new URLSearchParams(Object.keys(vraag).filter((k) => k in VAST).map((k) => [k, VAST[k]])); return { url: p.size ? `${url}?${p}` : url }; }), ...EXTRA];
}

/**
 * Hoeveel de hoofddraad van de schijf zou lezen als er niets in het geheugen stond (zoals vlak na een herstart), in MB. Dat hangt niet af van hoe snel
 * de schijf hier is. Wat op de achtergrond gebeurt telt niet mee, en wat naast de cloud gaat (src/leesdraad.ts) ook niet. Alleen op Linux.
 */
export function leesmeter(db: Database) {
  const stand = `/proc/self/task/${process.pid}/io`, tot = () => Number(/rchar: (\d+)/.exec(fs.readFileSync(stand, "utf8"))![1]);
  const nu = new AsyncLocalStorage<Map<string, number>>(), soort = Object.getPrototypeOf(db.prepare("SELECT 1")) as Record<string, (...a: unknown[]) => unknown>;
  const kan = fs.existsSync(stand), tel = (wat: string, was: number) => { const m = nu.getStore(); if (m) m.set(wat, (m.get(wat) ?? 0) + (tot() - was) / 1e6); };
  if (kan) {
    for (const naam of ["all", "get", "run"]) { const echt = soort[naam]; soort[naam] = function (this: { source: string }, ...a: unknown[]) { const was = nu.getStore() ? tot() : 0; try { return echt.apply(this, a); } finally { tel(this.source, was); } }; }
    const rijen = soort.iterate; soort.iterate = function* (this: { source: string }, ...a: unknown[]) {
      const it = rijen.apply(this, a) as IterableIterator<unknown>;
      try { for (;;) { const was = nu.getStore() ? tot() : 0, r = it.next(); tel(this.source, was); if (r.done) return; yield r.value; } } finally { it.return?.(); }
    };
  }
  return { kan, async meet<T>(werk: () => T | Promise<T>): Promise<{ uit: T; mb: number; per: { mb: number; vraag: string }[] }> {
    db.pragma("shrink_memory"); const m = new Map<string, number>(), uit = await nu.run(m, async () => werk());
    return { uit, mb: [...m.values()].reduce((n, x) => n + x, 0), per: [...m].map(([vraag, mb]) => ({ mb, vraag: vraag.replace(/\s+/g, " ").trim() })).sort((x, y) => y.mb - x.mb) };
  } };
}
