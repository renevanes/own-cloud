/**
 * Een Dienst met honderden klanten: bestellen, dagelijks verkeer, bijwerken, bewaken, storingen en opzeggen. Alles is nagebootst (test/helpers/veel-klanten.ts);
 * er gaat niets naar buiten en er is geen echte aanbieder bij betrokken. Duurt met 500 klanten een paar minuten.
 *
 *   node --import ./scripts/ts.mjs scripts/proef-klanten.ts [klanten=500] [onderdeel,onderdeel]
 *
 * Onderdelen: bestellen, verkeer, bijwerken, beheer, bewaker, haperen, storing, weggeweest, opzeggen. Klanten worden altijd besteld; zonder `bestellen` in de lijst gaat dat snel en zonder te meten. Eindigt met een fout
 * als iets over zijn grens gaat. PROEF_LOG=1 laat ook het logboek van de Dienst zien.
 */
import { LEEG, beurt } from "../src/cluster/bijwerktijd.js";
import { type Antwoord, samen, slaap, veelKlanten } from "../test/helpers/veel-klanten.js";
import { cloudDns } from "../test/helpers/veel-klanten-dns.js";

const aantal = Number(process.argv[2] ?? 500), alleen = process.argv[3]?.split(","), TEMPO = 20, DAG = 86400_000;
const p = await veelKlanten({ tempo: TEMPO }), { db, a, mail } = p, baas = p.eigenaar();
const uitslag: { wat: string; waarde: number; grens: number; eenheid: string }[] = [];
/** Meet iets waar een grens bij hoort. */
const eis = (wat: string, waarde: number, grens: number, eenheid = "") => { uitslag.push({ wat, waarde, grens, eenheid }); console.log(`  ${waarde <= grens ? "goed" : "FOUT"}  ${wat}: ${Math.round(waarde * 10) / 10}${eenheid} (hooguit ${grens}${eenheid})`); };
const weet = (tekst: string) => console.log(`        ${tekst}`);
const tel = (sql: string, ...x: unknown[]) => (db.prepare(sql).pluck().get(...x) as number) ?? 0;
const stil = () => p.doe<{ max: number; cpu: number; mb: number }>("stil");
const duur = async (f: () => Promise<unknown>) => { const t = performance.now(); await f(); return performance.now() - t; };
const p95 = (l: Antwoord[]) => l.map((r) => r.ms).sort((x, y) => x - y)[Math.floor(l.length * 0.95)] ?? 0;
const mails = (re: RegExp) => mail.st.mails.filter((m) => re.test(m.onderwerp)).length;
const tot = async (klaar: () => boolean, max: number) => { const t = Date.now(); while (!klaar() && Date.now() - t < max) await slaap(50); return Date.now() - t; };

const DELEN: Record<string, () => Promise<void>> = {
  async bestellen() {
    const klanten = Array.from({ length: aantal }, (_, i) => p.klant(i, i % 20 < 8 ? "klein" : i % 20 < 17 ? "compleet" : "ruim"));
    const snel = !!alleen && !alleen.includes("bestellen"); a.st.grenzen = !snel;
    await p.doe("lussen"); await stil();
    const r: Antwoord[] = [], t0 = Date.now(), minuten = () => ((Date.now() - t0) * TEMPO) / 60_000;
    // Zoals het gaat: het scherm zegt "probeer het zo opnieuw", en dat doet de klant na een halve minuut.
    let opnieuw = 0;
    await samen(klanten, 25, async (k) => { for (let i = 0; i < 40; i++) { const x = await p.bestel(k); r.push(x); if (x.status === 200) return void await p.betaal(k); opnieuw++; await slaap(30_000 / TEMPO); } });
    weet(`${r.filter((x) => x.status === 200).length} bestellingen geplaatst en betaald na ${Math.round(minuten())} minuten; ${opnieuw} keer moest een klant het opnieuw proberen`);
    await tot(() => tel("SELECT COUNT(*) FROM orders WHERE status IN ('ready','failed')") >= aantal, (180 * 60_000) / TEMPO);
    weet(`na ${Math.round(minuten())} minuten: ${tel("SELECT COUNT(*) FROM orders WHERE status = 'ready'")} klaar, ${tel("SELECT COUNT(*) FROM orders WHERE status = 'failed'")} mislukt, ${tel("SELECT COUNT(*) FROM orders WHERE status NOT IN ('ready','failed')")} nog bezig`);
    weet(`vragen aan de aanbieders: ${JSON.stringify(a.st.geteld)}, geweigerd: ${JSON.stringify(a.st.geweigerd)}`);
    if (!snel) {
    eis("bestelling die niet klaar kwam", aantal - tel("SELECT COUNT(*) FROM orders WHERE status = 'ready'"), 0);
    eis("minuten tot iedereen klaar is", minuten(), 120);
    eis("klant die opnieuw moet proberen", opnieuw, aantal / 50);
    eis("mail aan de beheerder", mail.st.mails.filter((m) => m.aan === "beheer@dienst.test").length, 3);
    eis("Dienst zelf bezet", (await stil()).max, 250, " ms");
    }
    // Voor de rest van de proef: wat nu nog bezig is, afmaken zonder de grenzen.
    a.st.grenzen = false; db.prepare("UPDATE orders SET next_attempt_at = 0").run();
    await tot(() => !tel("SELECT COUNT(*) FROM orders WHERE status IN ('paid','provisioning')"), 120_000);
    await samen(klanten, 20, (k) => p.pakket(k));
  },

  async verkeer() {
    a.opnieuw(); a.st.grenzen = false; await stil();
    const nu = Date.now(), dns = p.klanten.map((k) => cloudDns(p.url, k)), oud = p.klanten.map((k) => cloudDns(p.url, k, true));
    const m: Antwoord[] = [], melden = async () => { await samen(p.klanten, 60, async (k) => { m.push(await p.meld(k)); }); };
    const s = await duur(melden);
    weet(`${aantal} meldingen in ${Math.round(s)} ms; dat komt elk kwartier`);
    eis("melding van een cloud (95 van de 100)", p95(m), 500, " ms");
    eis("melding die niet goed aankwam", m.filter((x) => x.status !== 200).length, 0);
    // DNS: eerst alles erin, daarna een dag gewoon draaien. Nieuwe clouds, en clouds met een oudere versie die elke tien minuten alles sturen.
    for (const [naam, clouds] of [["nieuwe versie", dns], ["oudere versie", oud]] as const) {
      await samen(clouds, 60, (c) => c.ronde(nu));
      eis(`DNS die niet goed staat, ${naam}`, p.klanten.filter((k) => !["cloud/A", "mail/AAAA", "/MX", "_dmarc/TXT"].every((r) => a.up.st.desec.zones.get(k.domein)?.rrsets.has(r))).length + clouds.reduce((n, c) => n + c.st.fouten, 0), 0);
      a.opnieuw();
      const ronden = 6; for (let i = 1; i <= ronden; i++) await samen(clouds, 60, (c) => c.ronde(nu + i * 600_000));
      const perDag = ((a.st.geteld.desec ?? 0) / ronden) * 144;
      weet(`${naam}: ${perDag} vragen aan deSEC per dag voor alle clouds samen`);
      eis(`deSEC per dag, ${naam}`, perDag, 2000);
      eis(`deSEC per dag per domein, ${naam}`, (Math.max(0, ...a.st.zones.values()) / ronden) * 144, 300);
    }
    // Servers: elk half uur kijkt een cloud of er servers over zijn, en elke dag naar de prijzen.
    a.opnieuw();
    const l: Antwoord[] = [];
    for (let i = 0; i < 2; i++) await samen(p.klanten, 60, async (k) => { l.push(await p.vraag("GET", `/v1/servers/hetzner/servers?label_selector=cluster%3D${k.order}&per_page=50&page=1`, undefined, { authorization: k.server })); });
    await samen(p.klanten.slice(0, Math.ceil(aantal / 24)), 60, async (k) => { l.push(await p.vraag("GET", "/v1/servers/hetzner/server_types?per_page=50", undefined, { authorization: k.server })); });
    await p.doe("bewaker");
    eis("Hetzner per uur", a.st.geteld.hz ?? 0, 3600);
    eis("vraag over servers (95 van de 100)", p95(l), 500, " ms");
    eis("Dienst zelf bezet", (await stil()).max, 250, " ms");
  },

  /** Er is een nieuwe versie: elke cloud werkt zich bij, herstart en zet zijn DNS opnieuw, want na een herstart weet hij niet meer wat er stond. */
  async bijwerken() {
    const nu = Date.now(), uren = Array<number>(24).fill(0);
    for (const k of p.klanten) uren[Math.floor((beurt(LEEG, [0, 24], k.order, "1.281", nu) - nu) / 3600_000)]++;
    eis("clouds die in hetzelfde uur beginnen", Math.max(...uren), Math.max(5, aantal / 10));
    await samen(p.klanten.map((k) => cloudDns(p.url, k)), 60, (c) => c.ronde(nu));
    a.opnieuw(); a.st.grenzen = true; await stil();
    const na = p.klanten.map((k) => cloudDns(p.url, k)), m: Antwoord[] = [];
    await samen(p.klanten, 60, async (k, i) => { await na[i].ronde(nu); m.push(await p.meld(k, { versie: "1.281" })); });
    eis("vragen aan deSEC als alle clouds zich bijwerken", a.st.geteld.desec ?? 0, aantal);
    eis("DNS of melding die niet lukte", na.reduce((n, c) => n + c.st.fouten, 0) + m.filter((x) => x.status !== 200).length, 0);
    eis("cloud waarvan het beheer de nieuwe versie niet kent", aantal - tel("SELECT COUNT(*) FROM health WHERE version = '1.281'"), 0);
    a.st.grenzen = false;
  },

  async beheer() {
    vulJaar(); await stil();
    const adressen = (await p.doe<string[]>("adressen")).filter((x) => !/:|check|adressendienst|meekijken\/start|terug$/.test(x));
    const l: { url: string; r: Antwoord; max: number }[] = [];
    for (const url of adressen) { await p.vraag("GET", url, undefined, baas); await stil(); const r = await p.vraag("GET", url, undefined, baas); l.push({ url, r, max: (await stil()).max }); }
    l.sort((x, y) => y.r.ms - x.r.ms);
    for (const x of l.slice(0, 8)) weet(`${String(Math.round(x.r.ms)).padStart(5)} ms  bezet ${String(x.max).padStart(4)} ms  ${x.r.status}  ${x.url}`);
    eis(`traagste van ${l.length} schermen van het beheer`, l[0].r.ms, 250, " ms");
    weet(`stuk: ${l.filter((x) => x.r.status >= 500).map((x) => x.url).join(", ") || "geen"}`);
    const mb = await p.doe<number>("backup");
    eis(`back-up van de Dienst (${mb} MB) houdt hem bezet`, (await stil()).max, 250, " ms");
  },

  async bewaker() {
    a.opnieuw(); a.st.grenzen = false; await stil();
    const ms = await duur(() => p.doe("bewaker"));
    weet(`${JSON.stringify(a.st.geteld)} vragen in één ronde`);
    // Vragen aan aanbieders duren in deze proef `tempo` keer korter dan in het echt.
    eis("minuten voor één ronde van de bewaker, elk uur", (ms * TEMPO) / 60_000, 10);
  },

  /** Een aanbieder antwoordt niet meer terwijl er klanten bestellen. Klanten van wie de cloud stuk is, moeten dat gewoon horen. */
  async haperen() {
    a.st.grenzen = false; await p.doe("ronde");
    for (const k of p.klanten.slice(0, 3)) db.prepare("UPDATE orders SET status = 'provisioning', next_attempt_at = 0 WHERE id = ?").run(k.order), db.prepare("UPDATE steps SET state = 'wait' WHERE order_id = ? AND id = 'dns-token'").run(k.order);
    a.st.hangt.add("desec"); await slaap(4000);
    const ziek = p.klanten[aantal - 1]; await p.meld(ziek);
    db.prepare("UPDATE health SET healthy = 0, unhealthy_since = ? WHERE order_id = ?").run(Date.now() - DAG, ziek.order);
    const s = (await tot(() => !!tel("SELECT flagged_at FROM health WHERE order_id = ?", ziek.order), 100_000)) / 1000;
    eis("wachten op een bericht over een kapotte cloud terwijl deSEC hangt", s, 5, " s");
    a.st.hangt.clear(); db.prepare("UPDATE orders SET next_attempt_at = 0").run();
    await tot(() => !tel("SELECT COUNT(*) FROM orders WHERE status = 'provisioning'"), 240_000);
    await p.meld(ziek);
  },

  /** Een aanbieder valt uit: de helft van de clouds is tegelijk stuk. De mailserver doet over elke mail 300 ms. */
  async storing() {
    const helft = p.klanten.slice(0, Math.floor(aantal / 2));
    await samen(p.klanten, 50, (k) => p.meld(k)); await p.doe("ronde");
    mail.st.mails.length = 0; mail.st.ms = 300; await stil();
    await samen(helft, 50, (k) => p.meld(k, { gezond: false }));
    db.prepare("UPDATE health SET unhealthy_since = ? WHERE healthy = 0").run(Date.now() - 20 * 60_000);
    const s = (await tot(() => tel("SELECT COUNT(*) FROM health WHERE flagged_at IS NOT NULL") >= helft.length, 240_000)) / 1000;
    eis(`tot alle ${helft.length} klanten een bericht in hun app hebben`, s, 10, " s");
    // De eerste mail gaat meteen, de rest samen een kwartier later.
    await p.doe("klok", 16 * 60_000); await p.doe("ronde"); await tot(() => mails(/ongezond|probleem/i) >= 1, 10_000); await slaap(1000);
    eis("mail aan de beheerder over deze ene storing", mails(/ongezond|probleem/i) || 99, 5);
    await samen(helft, 50, (k) => p.meld(k)); await p.doe("ronde"); mail.st.ms = 0;
    eis("bericht dat blijft staan als alles weer werkt", tel("SELECT COUNT(*) FROM announcements WHERE auto = 1 AND ended_at IS NULL AND severity = 'storing'"), 0);
    eis("Dienst zelf bezet", (await stil()).max, 250, " ms");
  },

  /** De Dienst was zelf zeven uur weg. De clouds draaiden gewoon door; niemand mag een bericht krijgen dat zijn cloud stil is. */
  async weggeweest() {
    await samen(p.klanten, 50, (k) => p.meld(k)); mail.st.mails.length = 0;
    const voor = tel("SELECT COUNT(*) FROM announcements");
    await p.herstart(() => { db.prepare("UPDATE health SET reported_at = reported_at - ?").run(7 * 3600_000); db.prepare("UPDATE settings SET value = json_object('sinds', 1, 'laatst', ?) WHERE key = 'luistert'").run(Date.now() - 7 * 3600_000); });
    await p.doe("lussen"); await p.doe("ronde"); await slaap(3000);
    eis("onterecht bericht dat een cloud stil is", tel("SELECT COUNT(*) FROM announcements") - voor, 0);
    eis("onterechte mail aan de beheerder", mails(/meldt zich niet|ongezond/i), 0);
    // En wie daarna echt stil blijft, wordt wel opgemerkt.
    for (let i = 0; i < 40; i++) { await p.doe("klok", 10 * 60_000); if (i % 10 === 9) await samen(p.klanten.slice(1), 50, (k) => p.meld(k)); await p.doe("ronde"); }
    await tot(() => tel("SELECT COUNT(*) FROM health WHERE flagged_at IS NOT NULL") > 0, 5000);
    eis("cloud die echt stil is en niet wordt opgemerkt", 1 - tel("SELECT COUNT(*) FROM health WHERE flagged_at IS NOT NULL"), 0);
    await p.meld(p.klanten[0]);
  },

  async opzeggen() {
    a.opnieuw(); a.st.grenzen = true; mail.st.mails.length = 0; await stil();
    const r: Antwoord[] = [];
    const t = await duur(() => samen(p.klanten, 25, async (k) => { for (let i = 0; i < 20; i++) { const x = await p.vraag("POST", `/v1/orders/${k.order}/cancel`, {}, { authorization: k.token }); r.push(x); if (x.status === 200) return; await slaap(30_000 / TEMPO); } }));
    weet(`${aantal} opzeggingen in ${Math.round((t * TEMPO) / 60_000)} minuten`);
    eis("opzegging die opnieuw moest", r.filter((x) => x.status !== 200).length, aantal / 50);
    eis("abonnement dat bij Mollie doorloopt", a.up.st.mollie.subscriptions.filter((s) => s.status === "active").length, 0);
    a.st.grenzen = false; mail.st.ms = 100; mail.st.mails.length = 0;
    // Een week voor het wissen krijgt iedereen bericht, en daarna de beheerder wat er op te ruimen is.
    db.prepare("UPDATE orders SET ends_at = ?").run(new Date(Date.now() - 25 * DAG).toISOString().slice(0, 10));
    const s = (await tot(() => mails(/gewist/) >= aantal, 60_000)) / 1000;
    eis("klant zonder bericht dat zijn cloud wordt gewist", aantal - mails(/gewist/), 0);
    weet(`${aantal} berichten over het wissen in ${Math.round(s)} s`);
    db.prepare("UPDATE orders SET ends_at = ?").run(new Date(Date.now() - 40 * DAG).toISOString().slice(0, 10));
    mail.st.mails.length = 0; await tot(() => mails(/op te ruimen/i) >= 1, 20_000); await slaap(3000);
    eis("mail aan de beheerder over opruimen", mails(/op te ruimen/i), 5);
    mail.st.ms = 0;
    eis("Dienst zelf bezet", (await stil()).max, 250, " ms");
  },
};

/** Een jaar aan gegevens, zoals dat er staat als deze klanten een jaar klant zijn. */
function vulJaar() {
  const dag = (n: number) => new Date(Date.now() - n * DAG).toISOString().slice(0, 10), kent = JSON.stringify({ instellingen: Array.from({ length: 40 }, (_, i) => ({ id: `keuze-${"abcdefghijklmnopqrstuvwxyz"[i % 26]}${i > 25 ? "x" : ""}`, naam: `Keuze ${i}`, uitleg: "Een uitleg van een hele regel, zoals bij elke instelling in de cloud staat.", soort: "aan", standaard: true })), onderdelen: Array.from({ length: 25 }, (_, i) => ({ id: `deel-${"abcdefghijklmnopqrstuvwxyz"[i]}`, naam: `Deel ${i}`, uitleg: "Een uitleg van een hele regel, zoals bij elk onderdeel in de cloud staat." })) });
  const zet = { dag: db.prepare("INSERT OR IGNORE INTO gezondheid_dagen (order_id, dag, meldingen, gezond, versie, opslag) VALUES (?, ?, 96, 96, ?, 20000000000)"), pay: db.prepare("INSERT OR IGNORE INTO payments (id, order_id, status, sequence_type, subscription_id, amount, updated_at, kind, method, created_at, paid_at) VALUES (?, ?, 'paid', 'recurring', 'sub', '34.95', ?, 'recurring', 'directdebit', ?, ?)"),
    ev: db.prepare("INSERT INTO events (order_id, kind, detail, at) VALUES (?, ?, ?, ?)"), vr: db.prepare("INSERT OR IGNORE INTO tickets (id, customer_id, order_id, subject, status, created_at, updated_at) VALUES (?, ?, ?, 'Vraag', ?, ?, ?)"), tm: db.prepare("INSERT INTO ticket_messages (ticket_id, author, body, at) VALUES (?, 'customer', 'Hoe werkt dit?', ?)"),
    ck: db.prepare("INSERT OR REPLACE INTO cloud_kent (order_id, kent, stand, at) VALUES (?, ?, 'x', ?)"), an: db.prepare("INSERT OR IGNORE INTO announcements (id, title, body, severity, order_ids, auto, created_at, ended_at) VALUES (?, 'Je cloud heeft een probleem', 'Tekst', 'storing', ?, 1, ?, ?)") };
  db.transaction(() => {
    p.klanten.forEach((k, i) => {
      const klant = `k${i}`;
      for (let d = 0; d < 400; d++) zet.dag.run(k.order, dag(d), `1.${280 - Math.floor(d / 3)}`);
      for (let m = 0; m < 12; m++) { const t = Date.now() - m * 30 * DAG; zet.pay.run(`tr_${k.order}${m}`, k.order, t, t, t); }
      for (let e = 0; e < 60; e++) zet.ev.run(k.order, e % 2 ? "health-ok" : "health-problem", '["Een server antwoordt niet"]', Date.now() - e * 6 * DAG);
      for (let v = 0; v < 3; v++) { const t = Date.now() - (v * 40 + (i % 30)) * DAG; zet.vr.run(`v${i}-${v}`, klant, k.order, v ? "closed" : i % 25 ? "answered" : "open", t, t); for (let b = 0; b < 4; b++) zet.tm.run(`v${i}-${v}`, t); }
      for (let n = 0; n < 6; n++) zet.an.run(`b${i}-${n}`, JSON.stringify([k.order]), Date.now() - n * 50 * DAG, Date.now() - n * 50 * DAG + 3600_000);
      zet.ck.run(k.order, kent, Date.now());
    });
  })();
}

try {
  for (const [naam, doe] of Object.entries(DELEN)) {
    if (alleen && naam !== "bestellen" && !alleen.includes(naam)) continue;
    const t = Date.now(); console.log(`\n${naam}`);
    try { await doe(); } catch (e) { eis(`${naam} liep niet af: ${(e as Error).message}`, 1, 0); }
    weet(`(${Math.round((Date.now() - t) / 1000)} s)`);
  }
} finally { await p.close(); }
const over = uitslag.filter((u) => u.waarde > u.grens);
console.log(`\n${uitslag.length} eisen, ${over.length} niet gehaald${over.length ? `:\n${over.map((u) => `  ${u.wat}: ${Math.round(u.waarde * 10) / 10}${u.eenheid}, hooguit ${u.grens}${u.eenheid}`).join("\n")}` : ""}`);
process.exit(over.length ? 1 : 0);
