import http from "node:http";
import type { AddressInfo } from "node:net";
import crypto from "node:crypto";

/** Een nagebootst Spotify: inloggen met PKCE, bladzijden met `next`, afspeellijsten en de bibliotheek (stand december 2026). */
export async function nepSpotify() {
  const s = {
    basis: "", gevraagd: [] as string[], sleutel: "", ververs: "ververs-0", nr: 0, status: 0, wacht: 0, weigerVerversen: false, codes: new Map<string, { uitdaging: string; terug: string }>(),
    lijsten: [] as { id: string; naam: string; van: string; snap: string; nummers: string[]; verboden?: boolean }[], bieb: { tracks: [] as string[], shows: [] as string[], artists: [] as string[] }, geluisterd: [] as string[],
    /** Wat de gebruiker bij Spotify doet: toestemming geven. Geeft het adres terug waar de browser heen gaat. */
    toestaan(url: string) { const q = new URL(url).searchParams, code = `code-${++s.nr}`; s.codes.set(code, { uitdaging: q.get("code_challenge")!, terug: q.get("redirect_uri")! }); return `/api/spotify/terug?code=${code}&state=${q.get("state")}`; },
  };
  const ding = (soort: string, naam: string) => ({ uri: `spotify:${soort}:${naam.replace(/\W/g, "")}`, name: naam, artists: soort === "track" ? [{ name: "Zangeres" }, { name: "Band" }] : undefined, album: soort === "track" ? { name: "Album" } : undefined, duration_ms: 185_000, external_ids: { isrc: "NL123" } });
  const server = http.createServer((req, res) => {
    let ruw = ""; req.on("data", (d) => (ruw += d)); req.on("end", () => {
      const u = new URL(req.url!, s.basis), stuur = (status: number, b?: unknown, koppen = {}) => { res.writeHead(status, { "content-type": "application/json", ...koppen }).end(b === undefined ? "" : JSON.stringify(b)); }; s.gevraagd.push(`${req.method} ${u.pathname}`);
      if (u.pathname === "/api/token") {
        const f = new URLSearchParams(ruw), code = f.get("code") && s.codes.get(f.get("code")!);
        if (f.get("grant_type") === "authorization_code" ? !code || code.terug !== f.get("redirect_uri") || code.uitdaging !== crypto.createHash("sha256").update(f.get("code_verifier")!).digest("base64url") : s.weigerVerversen || f.get("refresh_token") !== s.ververs) return stuur(400, { error: "invalid_grant" });
        s.sleutel = `uur-${++s.nr}`; s.ververs = `ververs-${s.nr}`; return stuur(200, { access_token: s.sleutel, refresh_token: s.ververs, expires_in: 3600, scope: "playlist-read-private" });
      }
      if (req.headers.authorization !== `Bearer ${s.sleutel}`) return stuur(401, { error: { message: "expired" } });
      if (s.wacht) { s.wacht--; return stuur(429, {}, { "retry-after": "1" }); } if (s.status) return stuur(s.status, {});
      const p = u.pathname.replace("/v1", ""), blad = (l: unknown[]) => { const van = Number(u.searchParams.get("offset") ?? 0), n = Math.min(50, Number(u.searchParams.get("limit") ?? 20)), v = new URL(u); v.searchParams.set("offset", String(van + n)); return { items: l.slice(van, van + n), next: van + n < l.length ? v.href : null, total: l.length }; };
      if (p === "/me") return stuur(200, { id: "ik", display_name: "Test" });
      if (p === "/me/playlists" && req.method === "POST") { const b = JSON.parse(ruw), id = `Nieuw${s.lijsten.length}`; s.lijsten.push({ id, naam: b.name, van: "ik", snap: "s1", nummers: [] }); return stuur(201, { id }); }
      if (p === "/me/playlists") return stuur(200, blad(s.lijsten.map((l) => ({ id: l.id, name: l.naam, snapshot_id: l.snap, owner: { id: l.van, display_name: l.van }, items: { total: l.nummers.length } }))));
      const lijst = s.lijsten.find((l) => p === `/playlists/${l.id}/items`);
      if (lijst && req.method === "POST") { const { uris } = JSON.parse(ruw); if (uris.length > 100) return stuur(400, {}); lijst.nummers.push(...uris.map((x: string) => x.split(":")[2])); return stuur(201, { snapshot_id: "s2" }); }
      if (lijst) return lijst.verboden ? stuur(403, { error: { message: "Forbidden" } }) : stuur(200, blad(lijst.nummers.map((n) => ({ added_at: "2026-01-02T03:04:05Z", item: ding("track", n) }))));
      if (p === "/me/library" && req.method === "PUT") { for (const x of u.searchParams.get("uris")!.split(",")) s.bieb.tracks.unshift(x.split(":")[2]); return stuur(200); }
      if (p === "/me/tracks") return stuur(200, blad(s.bieb.tracks.map((n) => ({ added_at: "2026-01-01T00:00:00Z", track: ding("track", n) })))); if (p === "/me/shows") return stuur(200, blad(s.bieb.shows.map((n) => ({ show: ding("show", n) }))));
      if (p === "/me/following") return stuur(200, { artists: blad(s.bieb.artists.map((n) => ding("artist", n))) }); if (p === "/me/player/recently-played") return stuur(200, { items: s.geluisterd.map((n, i) => ({ played_at: `2026-02-0${i + 1}T10:00:00Z`, track: ding("track", n) })) });
      if (p === "/me/audiobooks") return stuur(404, {}); if (/^\/me\/(?:albums|episodes|top\/\w+)$/.test(p)) return stuur(200, blad([])); stuur(404, {});
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); server.unref(); s.basis = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return Object.assign(s, { sluit: () => server.close() });
}
