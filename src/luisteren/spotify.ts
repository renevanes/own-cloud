import zlib from "node:zlib";
import type { FastifyInstance } from "fastify";
import { tokenFrom, tokenUser, uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { isNotLeader } from "../cluster/fence.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { onderdeelAan } from "../gebruik/index.js";
import { meld } from "../meldingen/index.js";
import { registreerSoort } from "../meldingen/soorten.js";
import { publicHost } from "../security/appleProfile.js";
import { registreerVertrek } from "../vertrek/index.js";
import { blocked, deelSetup, fail, luisterDeel } from "./basis.js";
import { volgOpNaam } from "./podcasts.js";
import { alles, beginKoppelen, isWeg, koppelingVan, maakKoppeling, OPNIEUW, spotify, vergeet, type Koppeling } from "./spotifyapi.js";
import { regel } from "./tekst.js";

/** Spotify-backup: elke dag je afspeellijsten en bibliotheek bewaren, met oude versies, en terugzetten als er iets kwijt is. */
export const SPOTIFY_FEATURE = "spotify-v1";
luisterDeel("spotify", "Spotify-backup", "Bewaart elke dag je afspeellijsten en bibliotheek, zodat je ze kunt terugzetten.", "muzieklijst");
registreerSoort({ id: "spotify.koppeling", onderdeel: "luisteren", naam: "Spotify opnieuw koppelen", uitleg: "Als de backup van Spotify stopt omdat de koppeling verlopen is." });
registreerVertrek({ id: "spotify", naam: "Spotify-backup", eigen: true, tabellen: ["spotify_versies", "spotify_lijsten", "spotify_bieb", "spotify_geluisterd", "spotify_koppeling"] });

const DAG = 864e5, UUR = 36e5, VERSIES = 60, BLAD = 50;
type Json = Record<string, any>;
export interface Nummer { u: string; n: string; a: string; al: string; d: number; t: string; i?: string; l?: 1 }
/** Wat er naast de afspeellijsten in je bibliotheek staat. `veld`: waar het ding zelf in zit. */
const BIEB = {
  tracks: { pad: "/me/tracks", veld: "track" }, albums: { pad: "/me/albums", veld: "album" }, artists: { pad: "/me/following?type=artist", veld: "" },
  shows: { pad: "/me/shows", veld: "show" }, episodes: { pad: "/me/episodes", veld: "episode" }, audiobooks: { pad: "/me/audiobooks", veld: "" },
} as const;
type Soort = keyof typeof BIEB;
const SOORTEN = Object.keys(BIEB) as Soort[];
/** Wat je het meest hoort: alleen de laatste stand. */
const TOP = Object.fromEntries((["artists", "tracks"] as const).flatMap((w) => (["short", "medium", "long"] as const).map((t) => [`top-${w}-${t}`, `/me/top/${w}?time_range=${t}_term&limit=50`]))) as Record<string, string>;

const namen = (l: unknown) => (Array.isArray(l) ? l.map((x) => x?.name).filter(Boolean).join(", ") : "");
function nummer(x: Json, toegevoegd = "", lokaal = false): Nummer {
  const isrc = regel(String(x.external_ids?.isrc ?? ""), 20);
  return { u: String(x.uri ?? "").slice(0, 300), n: regel(String(x.name ?? ""), 300), a: regel(namen(x.artists) || namen(x.authors) || String(x.publisher ?? x.show?.name ?? ""), 300), al: regel(String(x.album?.name ?? x.show?.name ?? ""), 300), d: Math.max(0, Math.round(Number(x.duration_ms) || 0)), t: String(toegevoegd ?? "").slice(0, 30), ...(isrc ? { i: isrc } : {}), ...(lokaal || x.is_local ? { l: 1 as const } : {}) };
}
const pak = (l: Nummer[]) => zlib.gzipSync(JSON.stringify(l)), uitgepakt = (b: Buffer) => JSON.parse(zlib.gunzipSync(b, { maxOutputLength: 200e6 }).toString()) as Nummer[];
const sleutelVan = (x: Nummer) => (x.l || !x.u ? `${x.n}|${x.a}`.toLowerCase() : x.u);
/** Wat kwam erbij en wat ging eraf. Een nummer dat er twee keer in stond en nu één keer, telt als één eraf. */
export function verschil(voor: Nummer[], na: Nummer[]) {
  const over = new Map<string, number>(); for (const x of voor) over.set(sleutelVan(x), (over.get(sleutelVan(x)) ?? 0) + 1);
  const pakEr = (x: Nummer) => { const n = over.get(sleutelVan(x)) ?? 0; if (n) over.set(sleutelVan(x), n - 1); return n > 0; };
  const erbij = na.filter((x) => !pakEr(x)), eraf = voor.filter(pakEr); return { erbij, eraf };
}

// ───────── Backup ─────────

const stand = new Map<number, string>();
async function lijstenBij(me: number, k: Koppeling, nu: number) {
  const lijsten = await alles(me, `/me/playlists?limit=${BLAD}`), hier = new Map((db.prepare("SELECT * FROM spotify_lijsten WHERE user_id = ?").all(me) as Json[]).map((l) => [l.id as string, l])), gezien = new Set<string>(); let nr = 0;
  for (const p of lijsten) {
    const id = String(p.id ?? ""); if (!/^[A-Za-z0-9]{1,64}$/.test(id) || gezien.has(id)) continue; gezien.add(id); nr++;
    const oud = hier.get(id), snap = String(p.snapshot_id ?? "").slice(0, 200), eigen = p.owner?.id === k.spotify_id || p.collaborative === true, naam = regel(String(p.name || "Afspeellijst"), 200); stand.set(me, `${nr} van ${lijsten.length}`);
    const bewaard = db.prepare("SELECT id, aantal FROM spotify_versies WHERE user_id = ? AND lijst_id = ? AND snap = ? ORDER BY op DESC LIMIT 1").get(me, id, snap) as { aantal: number } | undefined;
    let nummers: Nummer[] | null = null;
    if (!snap || !bewaard || oud?.snap !== snap) try {
      nummers = (await alles(me, `/playlists/${id}/items?limit=${BLAD}&additional_types=track,episode`, 20_000)).flatMap((e) => { const x = e.item ?? e.track; return x ? [nummer(x, e.added_at, e.is_local)] : []; });
    } catch (e) { if (!isWeg(e)) throw e; if (eigen && e.code === 404) { gezien.delete(id); continue; } /* van een ander en niet te lezen: dan alleen de naam */ }
    const laatste = nummers && (db.prepare("SELECT inhoud FROM spotify_versies WHERE user_id = ? AND lijst_id = ? ORDER BY op DESC, id DESC LIMIT 1").pluck().get(me, id) as Buffer | undefined), vorige = laatste && uitgepakt(laatste);
    db.transaction(() => {
      db.prepare(`INSERT INTO spotify_lijsten (user_id, id, naam, eigenaar, eigen, tekst, beeld, snap, aantal, volgorde) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT DO UPDATE SET naam = excluded.naam, eigenaar = excluded.eigenaar, eigen = excluded.eigen, tekst = excluded.tekst, beeld = excluded.beeld, snap = excluded.snap, aantal = excluded.aantal, volgorde = excluded.volgorde, weg = NULL`)
        .run(me, id, naam, regel(String(p.owner?.display_name ?? p.owner?.id ?? ""), 120), Number(eigen), regel(String(p.description ?? ""), 500), /^https:\/\//.test(p.images?.[0]?.url ?? "") ? String(p.images[0].url).slice(0, 500) : "", snap, nummers?.length ?? bewaard?.aantal ?? Number(p.items?.total ?? p.tracks?.total ?? 0), nr);
      // Alleen een nieuwe versie als er echt iets anders is, ook als Spotify zelf een nieuw kenmerk geeft.
      if (nummers && !(vorige && vorige.length === nummers.length && vorige.every((x, i) => sleutelVan(x) === sleutelVan(nummers![i])))) {
        const v = verschil(vorige ?? [], nummers); db.prepare("INSERT INTO spotify_versies (user_id, lijst_id, snap, op, aantal, erbij, eraf, inhoud) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(me, id, snap, nu, nummers.length, vorige ? v.erbij.length : 0, v.eraf.length, pak(nummers));
        db.prepare("DELETE FROM spotify_versies WHERE user_id = ? AND lijst_id = ? AND id NOT IN (SELECT id FROM spotify_versies WHERE user_id = ? AND lijst_id = ? ORDER BY op DESC, id DESC LIMIT ?)").run(me, id, me, id, VERSIES);
      } else if (nummers) db.prepare("UPDATE spotify_versies SET snap = ? WHERE id = (SELECT id FROM spotify_versies WHERE user_id = ? AND lijst_id = ? ORDER BY op DESC, id DESC LIMIT 1)").run(snap, me, id);
    })();
  }
  db.transaction(() => { for (const id of hier.keys()) if (!gezien.has(id)) db.prepare("UPDATE spotify_lijsten SET weg = COALESCE(weg, ?) WHERE user_id = ? AND id = ?").run(nu, me, id); })();
}
async function biebBij(me: number, soort: Soort, nu: number) {
  const { pad, veld } = BIEB[soort], rij = await alles(me, `${pad}${pad.includes("?") ? "&" : "?"}limit=${BLAD}`);
  const l = rij.flatMap((e) => { const x = (veld && e[veld]) || e; return x?.uri ? [nummer(x, e.added_at)] : []; });
  db.transaction(() => {
    db.prepare("UPDATE spotify_bieb SET weg = COALESCE(weg, ?) WHERE user_id = ? AND soort = ?").run(nu, me, soort);
    const zet = db.prepare("INSERT INTO spotify_bieb (user_id, soort, uri, naam, maker, album, duur, toegevoegd, volgorde) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET naam = excluded.naam, maker = CASE WHEN excluded.maker <> '' THEN excluded.maker ELSE maker END, album = excluded.album, duur = excluded.duur, toegevoegd = excluded.toegevoegd, volgorde = excluded.volgorde, weg = NULL");
    l.forEach((x, i) => zet.run(me, soort, x.u, x.n, x.a, x.al, x.d, x.t, i));
  })();
}
async function restBij(me: number) {
  for (const [soort, pad] of Object.entries(TOP)) {
    const l = ((await spotify(me, pad)).items ?? []) as Json[];
    db.transaction(() => { db.prepare("DELETE FROM spotify_bieb WHERE user_id = ? AND soort = ?").run(me, soort); const zet = db.prepare("INSERT OR IGNORE INTO spotify_bieb (user_id, soort, uri, naam, maker, album, duur, volgorde) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"); l.filter((x) => x?.uri).forEach((x, i) => { const n = nummer(x); zet.run(me, soort, n.u, n.n, n.a, n.al, n.d, i); }); })();
  }
  // Spotify onthoudt alleen de laatste vijftig; hier groeit het door.
  const net = ((await spotify(me, "/me/player/recently-played?limit=50")).items ?? []) as Json[];
  db.transaction(() => { const zet = db.prepare("INSERT OR IGNORE INTO spotify_geluisterd (user_id, op, uri, naam, maker) VALUES (?, ?, ?, ?, ?)"); for (const e of net) if (e?.track?.uri && e.played_at) { const n = nummer(e.track); zet.run(me, String(e.played_at).slice(0, 30), n.u, n.n, n.a); } })();
}
/** Eén tegelijk per persoon: backup of terugzetten. */
async function alleen<T>(me: number, werk: () => Promise<T>): Promise<T> { if (stand.has(me)) throw fail(409, "Er loopt al een backup. Wacht tot die klaar is."); stand.set(me, ""); try { return await werk(); } finally { stand.delete(me); } }
export async function spotifyBackup(me: number, nu = Date.now()) {
  const k = koppelingVan(me); if (!k?.sleutel) throw fail(409, OPNIEUW);
  await alleen(me, async () => {
    try {
      await lijstenBij(me, k, nu); let mis = "";
      for (const s of SOORTEN) try { stand.set(me, "bibliotheek"); await biebBij(me, s, nu); } catch (e) { if (isNotLeader(e) || (e as { statusCode?: number }).statusCode === 409) throw e; if (s !== "audiobooks") mis = "Niet alles uit je bibliotheek kwam binnen. Morgen probeert je cloud het opnieuw."; } // luisterboeken zijn er niet in elk land
      try { await restBij(me); } catch (e) { if (isNotLeader(e) || (e as { statusCode?: number }).statusCode === 409) throw e; mis ||= "Niet alles uit je bibliotheek kwam binnen. Morgen probeert je cloud het opnieuw."; }
      db.prepare("UPDATE spotify_koppeling SET gelukt = ?, volgende = ?, fout = ? WHERE user_id = ?").run(nu, nu + DAG, mis || null, me);
    } catch (e) {
      if (isNotLeader(e)) throw e;
      const uitleg = (e as { statusCode?: number }).statusCode || isWeg(e) ? (e as Error).message : "De backup lukte niet"; if (!(e as { statusCode?: number }).statusCode) console.error("spotify:", (e as Error).message);
      db.prepare("UPDATE spotify_koppeling SET fout = ?, volgende = ? WHERE user_id = ?").run(uitleg, nu + 3 * UUR, me);
      if (uitleg === OPNIEUW) meld(me, "spotify.koppeling", { titel: "Koppel Spotify opnieuw", tekst: "De backup van je muziek staat stil tot je opnieuw koppelt.", link: "deel/spotify", sleutel: `spotify:${k.gekoppeld}` }, nu);
      throw e;
    }
  });
}
export async function spotifyRonde(nu = Date.now()) {
  if (!runtime.isLeader() || blocked(SPOTIFY_FEATURE) || !onderdeelAan("spotify")) return;
  for (const me of db.prepare("SELECT user_id FROM spotify_koppeling WHERE sleutel IS NOT NULL AND volgende <= ? ORDER BY volgende LIMIT 5").pluck().all(nu) as number[]) if (!stand.has(me) && onderdeelAan("spotify", me)) await spotifyBackup(me, nu).catch(() => { /* staat bij de koppeling */ });
}

// ───────── Terugzetten ─────────

const terugTeZetten = (x: Nummer) => !x.l && /^spotify:(?:track|episode):[A-Za-z0-9]+$/.test(x.u);
const inDelen = <T>(l: T[], n: number) => Array.from({ length: Math.ceil(l.length / n) }, (_, i) => l.slice(i * n, (i + 1) * n));
/** Altijd als nieuwe, besloten afspeellijst: wat nu in Spotify staat blijft zoals het is. */
async function zetLijstTerug(me: number, naam: string, l: Nummer[]) {
  const uris = l.filter(terugTeZetten).map((x) => x.u); if (!uris.length) throw fail(400, "In deze lijst staat niets dat terug kan naar Spotify");
  const nieuw = await spotify(me, "/me/playlists", "POST", { name: `${naam} (teruggezet)`.slice(0, 100), public: false, description: "Teruggezet uit een backup" }), id = String(nieuw.id ?? ""); if (!/^[A-Za-z0-9]+$/.test(id)) throw fail(502, "Spotify maakte geen nieuwe lijst");
  let klaar = 0; try { for (const deel of inDelen(uris, 100)) { await spotify(me, `/playlists/${id}/items`, "POST", { uris: deel }); klaar += deel.length; stand.set(me, `${klaar} van ${uris.length}`); } }
  catch (e) { throw klaar ? fail(502, `Niet alles is teruggezet: ${klaar} van ${uris.length} nummers. De nieuwe lijst staat wel in Spotify.`) : e; }
  return { aantal: uris.length, over: l.length - uris.length, link: `https://open.spotify.com/playlist/${id}` };
}

// ───────── Voor het scherm ─────────

const netjesCel = (s: string) => { const t = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; return /[;"\r\n]/.test(t) ? `"${t.replaceAll('"', '""')}"` : t; }; // geen formules in een rekenblad
const webadresVan = (u: string) => { const p = /^spotify:(\w+):([A-Za-z0-9]+)$/.exec(u); return p ? `https://open.spotify.com/${p[1]}/${p[2]}` : ""; };
const klok = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, "0")}`;
const csv = (l: Nummer[]) => `\ufeffNr;Titel;Artiest;Album;Duur;Toegevoegd;Link;ISRC\r\n${l.map((x, i) => [String(i + 1), x.n, x.a, x.al, x.d ? klok(x.d) : "", x.t.slice(0, 10), webadresVan(x.u), x.i ?? ""].map(netjesCel).join(";")).join("\r\n")}\r\n`;
const mijnLijst = (me: number, id: string) => { const l = db.prepare("SELECT id, naam, eigenaar, eigen, tekst, beeld, aantal, weg FROM spotify_lijsten WHERE user_id = ? AND id = ?").get(me, id) as Json | undefined; if (!l) throw fail(404, "Deze lijst staat niet in je backup"); return l; };
const mijnVersie = (me: number, id: string, versie?: number) => db.prepare(`SELECT id, op, aantal, inhoud FROM spotify_versies WHERE user_id = ? AND lijst_id = ? ${versie ? "AND id = ?" : ""} ORDER BY op DESC, id DESC LIMIT 1`).get(...[me, id, ...(versie ? [versie] : [])]) as { id: number; op: number; aantal: number; inhoud: Buffer } | undefined;
const biebLijst = (me: number, soort: string, weg: boolean) => (db.prepare(`SELECT uri, naam, maker, album, duur, toegevoegd FROM spotify_bieb WHERE user_id = ? AND soort = ? AND weg IS ${weg ? "NOT " : ""}NULL ORDER BY volgorde`).all(me, soort) as Json[]).map((x): Nummer => ({ u: x.uri, n: x.naam, a: x.maker, al: x.album, d: x.duur, t: x.toegevoegd }));
const terugAdres = (req: Parameters<typeof publicHost>[0]) => { const { host, port } = publicHost(req); return `https://${host}${port === 443 ? "" : `:${port}`}/api/spotify/terug`; };

const soorten = { enum: [...SOORTEN, ...Object.keys(TOP), "geluisterd"] }, blad = { q: string(200), vanaf: integer(0), aantal: integer(1, 100) }, lijstId = string(64);
const bladVan = (l: Nummer[], v: { q?: string; vanaf?: number; aantal?: number }) => { const q = (v.q ?? "").trim().toLowerCase(), uit = q ? l.filter((x) => `${x.n} ${x.a} ${x.al}`.toLowerCase().includes(q)) : l; return { totaal: uit.length, items: uit.slice(v.vanaf ?? 0, (v.vanaf ?? 0) + (v.aantal ?? 25)) }; };

/** Je hele backup als tekst; ook voor "Al je gegevens downloaden" (src/export.ts), dat uit een kopie van de database leest. */
export function alsBestand(me: number, bron: Pick<typeof db, "prepare"> = db): string {
  const nieuwste = bron.prepare("SELECT inhoud FROM spotify_versies WHERE user_id = ? AND lijst_id = ? ORDER BY op DESC, id DESC LIMIT 1").pluck();
  const lijsten = (bron.prepare("SELECT id, naam, eigenaar, eigen, tekst, weg FROM spotify_lijsten WHERE user_id = ? ORDER BY volgorde").all(me) as Json[]).map((l) => { const v = nieuwste.get(me, l.id) as Buffer | undefined; return { ...l, nummers: v ? uitgepakt(v) : null }; });
  return JSON.stringify({ soort: "spotify-backup", gemaakt: new Date().toISOString(), lijsten, bibliotheek: bron.prepare("SELECT soort, uri, naam, maker, album, toegevoegd, weg FROM spotify_bieb WHERE user_id = ? ORDER BY soort, volgorde").all(me), geluisterd: bron.prepare("SELECT op, uri, naam, maker FROM spotify_geluisterd WHERE user_id = ? ORDER BY op DESC").all(me) });
}

/** Hier komt je browser terug van Spotify. Dat kan een andere browser zijn dan waarin je bent ingelogd; daarom telt alleen `state`. */
export function spotifyTerug(app: FastifyInstance) {
  app.get<{ Querystring: { code?: string; state?: string; error?: string } }>("/api/spotify/terug", { schema: { querystring: { type: "object", properties: { code: string(3000), state: string(200), error: string(200) } } } }, async (req, reply) => {
    let titel = "Spotify is gekoppeld", tekst = "Je kunt dit venster sluiten en teruggaan naar Eigen Cloud. De eerste backup loopt."; const t = tokenFrom(req), wie = t ? tokenUser(t) ?? null : null;
    try { if (blocked(SPOTIFY_FEATURE)) throw fail(503, "Je servers worden nog bijgewerkt. Probeer het straks opnieuw."); const me = await maakKoppeling(req.query.state ?? "", req.query.error ? "" : req.query.code ?? "", wie); void spotifyBackup(me).catch(() => { /* staat bij de koppeling */ }); }
    catch (e) { titel = "Koppelen lukte niet"; tekst = (e as { statusCode?: number }).statusCode ? (e as Error).message : "Probeer het opnieuw in Eigen Cloud."; }
    return reply.type("text/html; charset=utf-8").header("Cache-Control", "no-store").header("Referrer-Policy", "no-referrer").send(`<!doctype html><html lang="nl"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${titel}</title><body style="font:17px/1.5 system-ui;max-width:32rem;margin:15vh auto;padding:0 1.2rem"><h1 style="font-size:1.4rem">${titel}</h1><p>${tekst}</p><p><a href="/#deel/spotify">Naar Eigen Cloud</a></p>`);
  });
}
export function spotifyRoutes(app: FastifyInstance) {
  deelSetup(app, "spotify", SPOTIFY_FEATURE);
  const overzicht = (me: number, adres: string) => {
    const k = koppelingVan(me), n = new Map((db.prepare("SELECT soort, SUM(weg IS NULL) AS n, SUM(weg IS NOT NULL) AS weg FROM spotify_bieb WHERE user_id = ? GROUP BY soort").all(me) as { soort: string; n: number; weg: number }[]).map((x) => [x.soort, x]));
    return {
      adres, koppeling: k ? { clientId: k.client_id, naam: k.naam, aan: !!k.sleutel, gelukt: k.gelukt, fout: k.fout } : null, bezig: stand.get(me) ?? null,
      lijsten: db.prepare("SELECT id, naam, eigenaar, eigen, beeld, aantal, weg, EXISTS (SELECT 1 FROM spotify_versies v WHERE v.user_id = l.user_id AND v.lijst_id = l.id) AS inhoud FROM spotify_lijsten l WHERE user_id = ? ORDER BY weg IS NOT NULL, volgorde").all(me),
      bieb: [...SOORTEN, ...Object.keys(TOP)].map((soort) => ({ soort, aantal: n.get(soort)?.n ?? 0, weg: n.get(soort)?.weg ?? 0 })).concat({ soort: "geluisterd", aantal: db.prepare("SELECT COUNT(*) FROM spotify_geluisterd WHERE user_id = ?").pluck().get(me) as number, weg: 0 }).filter((x) => x.aantal || x.weg),
    };
  };
  app.get("/api/spotify", async (req) => overzicht(uid(req), terugAdres(req)));
  app.post<{ Body: { clientId: string } }>("/api/spotify/koppel", { schema: { body: object({ clientId: string(100) }, ["clientId"]) } }, async (req) => {
    const id = req.body.clientId.trim(); if (!/^[0-9a-f]{32}$/i.test(id)) throw fail(400, "Een Client ID heeft 32 tekens: cijfers en de letters a tot en met f"); return { url: beginKoppelen(uid(req), id, terugAdres(req)) };
  });
  /** Alleen de koppeling: wat bewaard is blijft. */
  app.delete("/api/spotify/koppel", async (req) => { const me = uid(req); vergeet(me); db.prepare("DELETE FROM spotify_koppeling WHERE user_id = ?").run(me); return { ok: true }; });
  app.post("/api/spotify/backup", async (req) => { const me = uid(req); if (!koppelingVan(me)?.sleutel) throw fail(409, OPNIEUW); if (!stand.has(me)) void spotifyBackup(me).catch(() => { /* staat bij de koppeling */ }); return { ok: true }; });

  app.get<{ Params: { id: string }; Querystring: { versie?: number; q?: string; vanaf?: number; aantal?: number } }>("/api/spotify/lijst/:id", { schema: { params: object({ id: lijstId }), querystring: object({ versie: integer(1), ...blad }) } }, async (req) => {
    const me = uid(req), lijst = mijnLijst(me, req.params.id), v = mijnVersie(me, req.params.id, req.query.versie);
    return { lijst: { ...lijst, link: `https://open.spotify.com/playlist/${lijst.id}` }, versie: v?.id ?? null, versies: db.prepare("SELECT id, op, aantal, erbij, eraf FROM spotify_versies WHERE user_id = ? AND lijst_id = ? ORDER BY op DESC, id DESC").all(me, lijst.id), ...bladVan(v ? uitgepakt(v.inhoud) : [], req.query) };
  });
  app.get<{ Params: { id: string }; Querystring: { versie?: number } }>("/api/spotify/lijst/:id/csv", { schema: { params: object({ id: lijstId }), querystring: object({ versie: integer(1) }) } }, async (req, reply) => {
    const me = uid(req); mijnLijst(me, req.params.id); const v = mijnVersie(me, req.params.id, req.query.versie); if (!v) throw fail(404, "De inhoud van deze lijst is niet bewaard");
    return reply.type("text/csv; charset=utf-8").header("Content-Disposition", 'attachment; filename="afspeellijst.csv"').send(csv(uitgepakt(v.inhoud)));
  });
  app.post<{ Params: { id: string }; Body: { versie?: number } }>("/api/spotify/lijst/:id/terug", { schema: { params: object({ id: lijstId }), body: object({ versie: integer(1) }) } }, async (req) => {
    const me = uid(req), l = mijnLijst(me, req.params.id), v = mijnVersie(me, req.params.id, req.body.versie); if (!v) throw fail(404, "De inhoud van deze lijst is niet bewaard"); return alleen(me, () => zetLijstTerug(me, l.naam as string, uitgepakt(v.inhoud)));
  });
  app.get<{ Params: { soort: string }; Querystring: { weg?: boolean; q?: string; vanaf?: number; aantal?: number } }>("/api/spotify/bieb/:soort", { schema: { params: object({ soort: soorten }), querystring: object({ weg: { type: "boolean" }, ...blad }) } }, async (req) => {
    const me = uid(req), { soort } = req.params; if (soort === "geluisterd") return bladVan((db.prepare("SELECT op, uri, naam, maker FROM spotify_geluisterd WHERE user_id = ? ORDER BY op DESC").all(me) as Json[]).map((x) => ({ u: x.uri, n: x.naam, a: x.maker, al: "", d: 0, t: x.op })), req.query);
    return bladVan(biebLijst(me, soort, !!req.query.weg), req.query);
  });
  /** Wat uit je bibliotheek verdween weer bewaren in Spotify, het oudste eerst zodat de volgorde klopt. */
  app.post<{ Params: { soort: Soort } }>("/api/spotify/bieb/:soort/terug", { schema: { params: object({ soort: { enum: SOORTEN } }) } }, async (req) => {
    const me = uid(req), { soort } = req.params, uris = biebLijst(me, soort, true).filter((x) => /^spotify:\w+:[A-Za-z0-9]+$/.test(x.u)).reverse().map((x) => x.u); if (!uris.length) throw fail(400, "Er is niets om terug te zetten");
    return alleen(me, async () => { for (const deel of inDelen(uris, 40)) { await spotify(me, `/me/library?uris=${encodeURIComponent(deel.join(","))}`, "PUT"); db.transaction(() => { for (const u of deel) db.prepare("UPDATE spotify_bieb SET weg = NULL WHERE user_id = ? AND soort = ? AND uri = ?").run(me, soort, u); })(); } return { aantal: uris.length }; });
  });
  /** Een podcast die je in Spotify volgt ook in Podcasts volgen: op naam, want Spotify zegt niet waar de feed staat. */
  app.post<{ Body: { uri: string } }>("/api/spotify/podcast", { schema: { body: object({ uri: string(300) }, ["uri"]) } }, async (req) => {
    const me = uid(req), naam = db.prepare("SELECT naam FROM spotify_bieb WHERE user_id = ? AND soort = 'shows' AND uri = ?").pluck().get(me, req.body.uri) as string | undefined; if (!naam) throw fail(404, "Deze podcast staat niet in je backup");
    if (!onderdeelAan("podcasts", me)) throw fail(400, "Zet eerst Podcasts aan bij Uitbreidingen"); return { naam, id: await volgOpNaam(me, naam) };
  });
  /** Alles in één bestand, ook wat al uit Spotify verdween. */
  app.get("/api/spotify/alles", async (req, reply) => {
    return reply.type("application/json; charset=utf-8").header("Content-Disposition", 'attachment; filename="spotify-backup.json"').send(alsBestand(uid(req)));
  });
}
