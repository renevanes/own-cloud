/*
 * Alvast klaarzetten wat je zonder verbinding nodig hebt, ook als je dat scherm nog niet opende. De server plakt dit bestand achter sw.js
 * (src/webschil.ts) en het gebruikt de functies daarvan.
 *
 * Eerst alle lijsten, want daarmee openen de schermen; daarna de teksten en voorbeelden, en als laatste wat verder weg ligt. Van elk deel
 * onthouden we bij welke stand (src/stand.ts) het hoort: is daar niets veranderd en staat het er nog, dan slaan we het over. Zo kost een nieuwe
 * mail niet ook je hele agenda, en gaat een klus die halverwege stopte de volgende keer verder. Een nieuw onderdeel: een regel met `deel`.
 */
const HALVE_DAG = 12 * 3600_000, TEGELIJK = 4;
/** Een paar tegelijk, zodat het opschiet en je cloud toch ruimte houdt voor wat je zelf doet. Bij een fout stoppen we met de rest. */
async function samen(dingen, doe) {
  const rij = [...dingen]; await Promise.all(Array.from({ length: TEGELIJK }, async () => { while (rij.length) try { await doe(rij.shift()); } catch (e) { rij.length = 0; throw e; } }));
}
/** Voor het scherm: is alles klaargezet, en wanneer? */
async function voorraadStand() { const v = await table("meta", "get", "voorraad"); return { bezig: !!vullen, klaar: v?.klaar ?? null }; }

/** De eigenaar zette een app voor je uit (src/rechten): wat ervan op dit toestel staat gaat weg. Wijzigingen die nog wachten niet, daar kies je zelf over. */
const VAN_APP = { mail: /^\/api\/mail\//, agenda: /^\/api\/(calendars|events)/, contacten: /^\/api\/(contacts|adresboeken)/, fotos: /^\/api\/photos/, bestanden: /^\/api\/bestanden/, taken: /^\/api\/taken/, notities: /^\/api\/notities/ };
async function appDicht(apps) {
  const c = await config(); if (!c?.enabled) return; const cache = await kast(c);
  for (const k of await cache.keys()) if (apps.some((a) => VAN_APP[a]?.test(new URL(k.url).pathname))) await cache.delete(k);
  if (apps.includes("bestanden")) for (const f of await kept()) await drop(f.id);
  vergeetZoeklijst();
}

function vul(mail = {}) {
  return vullen ??= (async () => {
    const c = await config(); if (!c?.enabled) return;
    const r = await fetch("/api/stand", { cache: "no-store", credentials: "same-origin" }); if (!r.ok) return;
    // Met meer postvakken vraagt de app ze samen op; `mail` is dan dat adres (offline.js).
    const delen = await r.json(), nu = new Date(), vak = /^\?postvak=(alle|\d+)$/.test(mail.postvak ?? "") ? mail.postvak.replace("?", "&") : "";
    const basis = JSON.stringify([c, nu.toDateString(), PUBLIC, vak]), vorige = await table("meta", "get", "voorraad");
    const v = vorige?.basis === basis && Date.now() - vorige.op < HALVE_DAG ? vorige : { basis, op: Date.now(), klaar: vorige?.klaar ?? null, delen: {} };
    const cache = await kast(c), er = new Set((await cache.keys()).map((k) => k.url)), adres = (pad) => new URL(pad, self.location.origin), begin = Date.now(); let gedaan = 0;
    const bewaard = async (pad) => (await cache.match(pad))?.json(), staat = (pad) => er.has(adres(pad).href);
    /** Eén deel. `doe` krijgt `haal`, dat ophaalt en bewaart en het antwoord teruggeeft (null: dat mag of kan niet). */
    const deel = (naam, van, doe) => async () => {
      const stand = van.map((o) => delen[o]).join(" "), al = v.delen[naam]; if (al?.stand === stand && al.paden.every(staat)) return;
      const paden = [];
      await doe(async (pad, op) => {
        const request = new Request(adres(pad), { credentials: "same-origin" }); if (!allowed(adres(pad).pathname, c)) return null;
        const antwoord = await fetch(request, { cache: "no-store" }); if (!antwoord.ok) return null;
        const ook = antwoord.clone(); if (await remember(request, antwoord, c, op)) { er.add(request.url); paden.push(pad); } return ook.json();
      });
      gedaan++; v.delen[naam] = { stand, paden }; await table("meta", "put", v, "voorraad");
    };
    const maand = (n, dag) => new Date(nu.getFullYear(), nu.getMonth() + n, dag).getTime(), JAAR = 395 * 24 * 3600_000;
    const dag = (n) => { const d = new Date(nu.getFullYear(), nu.getMonth(), nu.getDate() + n, 12); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    const alles = async (haal, paden) => { for (const pad of paden) await haal(pad); }, lijsten = [["inbox", 200], ["archive", 100], ["sent", 50]].map(([map, n]) => `/api/mail/messages?folder=${map}&limit=${n}${vak}`), fotos = "/api/photos?limit=500", notities = "/api/notities?aantal=200";
    const map = (id) => `/api/bestanden?${new URLSearchParams({ sorteer: "naam", aantal: 200, vanaf: 0, ...(id ? { map: id } : {}) })}`;

    await samen([
      deel("kern", Object.keys(delen), async (haal) => {
        await alles(haal, ["/api/me", "/api/postvakken", "/api/mail/drafts", "/api/mail/outbox", `/api/mail/folders${vak && `?${vak.slice(1)}`}`]);
        // De aantallen per map kunnen we hier niet uitrekenen; berichten en taken per omgeving wel (omgevingVan).
        const omg = (await haal("/api/omgevingen"))?.lijst ?? []; if (omg.length > 1) await alles(haal, omg.map((o) => `/api/mail/folders?${vak && `${vak.slice(1)}&`}omgeving=${o.id}`));
      }),
      deel("mail", ["mail", "omgevingen"], (haal) => alles(haal, lijsten)),
      deel("agenda", ["agenda", "omgevingen"], (haal) => alles(haal, ["/api/calendars", `/api/events?from=${maand(-1, -7)}&to=${maand(4, 8)}`])),
      deel("taken", ["taken", "omgevingen"], (haal) => alles(haal, ["/api/taken/lijsten", "/api/taken?aantal=200"])),
      deel("contacten", ["contacten", "omgevingen"], (haal) => alles(haal, ["/api/contacts", "/api/adresboeken"])),
      deel("notities", ["notities", "omgevingen"], (haal) => haal(notities)),
      deel("map", ["bestanden", "omgevingen"], (haal) => haal(map())),
      deel("werk", ["werk", "agenda", "omgevingen"], async (haal) => {
        if (c.work && (await session()).onderdelen?.includes("werk")) await alles(haal, ["/api/klanten", "/api/uren/klok", `/api/uren/inzicht?jaar=${nu.getFullYear()}`, `/api/uren?van=${dag(-60)}&tot=${dag(30)}&aantal=500`, `/api/uren/voorstellen?van=${dag(-60)}&tot=${dag(30)}&tz=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`, `/api/facturen?wat=open&aantal=1&vandaag=${dag(0)}`, "/api/inkoop?aantal=1", "/api/bestellingen?wat=doen&aantal=1"]);
      }),
    ], (doe) => doe());
    await deel("fotos", ["fotos", "omgevingen"], (haal) => haal(fotos))();

    // Alle schermen en instellingen, om in te zoeken (sw-zoeken.js). Die veranderen alleen met een nieuwe versie; één keer per dag is genoeg.
    await deel("wijzer", [], (haal) => haal("/api/zoeken/wijzer"))();
    await deel("watnieuw", [], (haal) => haal("/api/watnieuw?aantal=60"))();
    // De tekst van een notitie alleen opnieuw halen als er iets aan veranderde.
    await deel("notitieteksten", ["notities", "omgevingen"], async (haal) => samen((await bewaard(notities))?.items ?? [], async (n) => {
      const pad = `/api/notities/${n.id}`, oud = await bewaard(pad), { begin, kaart, lijstje, omgeving, ...rest } = n; if (!oud || Object.keys(rest).some((k) => !gelijk(rest[k], oud[k]))) await haal(pad);
    }))();
    await deel("voorbeelden", ["fotos"], async () => samen((await bewaard(fotos) ?? []).slice(0, 60).filter((f) => f.has_thumb), async (f) => {
      const pad = `/api/photos/${f.id}/thumb${f.bewerkt ? `?v=${f.bewerkt}` : ""}`; if (staat(pad)) return;
      const request = new Request(adres(pad), { credentials: "same-origin" }), beeld = await fetch(request); if (beeld.ok) await remember(request, beeld, c);
    }))();
    // Een bericht verandert niet meer: wat er al staat halen we niet nog eens. /bekijk laat het ongelezen.
    await deel("mailteksten", ["mail"], async () => {
      const ids = (await Promise.all(lijsten.map(bewaard))).flatMap((l) => (l ?? []).map((m) => m.id));
      await samen(ids.filter((id) => !staat(`/api/mail/messages/${id}`)), async (id) => {
        const bericht = await fetch(`/api/mail/messages/${id}/bekijk`, { cache: "no-store", credentials: "same-origin" }); if (bericht.status === 404) return; if (!bericht.ok) throw new Error("later verder");
        await remember(new Request(adres(`/api/mail/messages/${id}`)), bericht, c);
      });
    })();
    // Elk gesprek waar iets in veranderde, zoals het scherm het vraagt (web/uitbreidingen/chat/gesprek.js).
    await deel("chat", ["chat"], async (haal) => {
      if (!c.chat || !(await session()).onderdelen?.includes("chat")) return; const oud = new Map((await bewaard("/api/chat"))?.items.map((g) => [g.id, g]));
      const lijst = (await haal("/api/chat"))?.items ?? [];
      await samen(lijst.slice(0, 30).map((g) => [g, `/api/chat/${g.id}?aantal=40`]), async ([g, pad]) => { if (!staat(pad) || !gelijk(g, oud.get(g.id))) await haal(pad); });
    })();
    // Elke pagina die sinds de vorige keer veranderde; de nieuwste eerst.
    await deel("wiki", ["wiki", "omgevingen"], async (haal) => {
      if (!c.wiki || !(await session()).onderdelen?.includes("wiki")) return; const bladen = [];
      await samen((await haal("/api/wiki"))?.ruimtes ?? [], async (r) => bladen.push(...(await haal(`/api/wiki/ruimtes/${r.id}`))?.paginas ?? []));
      await samen(bladen.sort((a, b) => b.op - a.op).slice(0, 400), async (p) => { const pad = `/api/wiki/paginas/${p.id}`; if ((await bewaard(pad))?.gewijzigd !== p.op) await haal(pad); });
    })();
    // Laag voor laag, eerst de bovenste mappen.
    await deel("mappen", ["bestanden", "omgevingen"], async (haal) => {
      if (!c.files) return; const inMap = (l) => (l?.items ?? []).filter((x) => x.isMap).map((x) => x.id);
      for (let laag = inMap(await bewaard(map())), over = 80; laag.length && over > 0;) { const deze = laag.slice(0, over), verder = new Map(); over -= deze.length; await samen(deze, async (id) => verder.set(id, inMap(await haal(map(id))))); laag = deze.flatMap((id) => verder.get(id) ?? []); }
    })();
    // Wat verder weg ligt, om in te zoeken en te bladeren. Voor de maanden rond nu telt wat hierboven al klaargezet is als het nieuwste (`begin`).
    await deel("jaren", ["agenda", "omgevingen"], async (haal) => { await haal(`/api/events?from=${maand(1, 1) - JAAR}&to=${maand(1, 1)}`, begin); await haal(`/api/events?from=${maand(2, 1)}&to=${maand(2, 1) + JAAR}`, begin); })();
    if (gedaan) { v.klaar = Date.now(); await table("meta", "put", v, "voorraad"); }
  })().catch(() => { /* geen verbinding: de volgende keer verder */ }).finally(() => { vullen = undefined; void notify(); });
}
