/**
 * Het programma zelf in je eigen opslag, zodat een nieuwe server ook kan beginnen als GitHub er niet is.
 *
 * In elke opslagplaats staat onder `programma/` de versie die je cloud draait: de server en de webserver, in losse delen met hun vingerafdruk als
 * naam. Verandert er bij een volgende versie maar een deel, dan komt alleen dat erbij. `nu.json` zegt welke versie het is, met het bewijs erbij:
 * ons kenmerk (uitgave.ts), dat de vingerafdruk van de hele versie noemt, en de lijsten waarmee elk deel daaruit volgt. Zo is van begin tot eind na
 * te kijken dat dit precies onze uitgave is, zonder iemand iets te vragen. Wie bij je opslag kan komen kan er dus geen ander programma neerzetten.
 *
 * De bestanden `index.json`, `manifest.json` en `oci-layout` maken er een map van die Docker zo kan inladen (LEESMIJ in de kopie thuis).
 * Alleen voor Intel en AMD. Bij een eigen bouw doen we dit niet: die staat niet onder onze handtekening, en houdt zijn kopie in `images/`.
 *
 * De ronde die dit bijhoudt staat in programmaronde.ts. Zonder database en zonder bestanden, want de console en de app beginnen hier ook een server mee.
 */
import crypto from "node:crypto";
import { Readable } from "node:stream";
import { opVolgorde } from "./startopslag.js";
import { toBuffer, type ObjectStore } from "./stores.js";
import { request } from "../verkeer.js";
import { haalKenmerk, haalStuk, keurZonderNet, NietEcht, waar, type Echt, type Kenmerk } from "./uitgave.js";

export const PROGRAMMA = "programma/";
const NU = `${PROGRAMMA}nu.json`, BLOBS = `${PROGRAMMA}blobs/sha256/`, CODE = `${PROGRAMMA}code/`;
/** De bestanden die Docker nodig heeft naast de delen. */
const LOS = ["index.json", "manifest.json", "oci-layout"];
const LAYOUT = '{"imageLayoutVersion":"1.0.0"}';

/** Eén deel: de vingerafdruk (sha256, hex) en hoe groot het is. */
export interface Deel { sha: string; size: number }
/** Een image: waar het vandaan komt, en de twee lijsten zoals ze in de registry staan (letterlijk, want hun vingerafdruk is het bewijs). */
export interface Pakket { image: string; index: string; manifest: string }
export interface Programma { v: 1; versie: string; /** Wanneer deze kopie gemaakt is. */ at: number; kenmerk: Kenmerk; server: Pakket; webserver: Pakket; /** De code waar deze versie uit gemaakt is. */ code?: Deel }
interface Open { /** Zo heet het image op de server. */ naam: string; soort: string; manifest: Deel; config: Deel; lagen: Deel[] }
export interface Ontleed { echt: Echt; server: Open; webserver: Open }

const sha = (b: Buffer | string) => crypto.createHash("sha256").update(b).digest("hex");
const HEX = /^[0-9a-f]{64}$/;

/** Kijkt alles na en geeft de delen. Gooit NietEcht als er iets niet bij onze uitgave hoort. */
export function ontleed(p: Programma): Ontleed {
  const w = waar(p.server.image);
  if (!w || waar(p.webserver.image)?.u !== w.u) throw new NietEcht("Dit programma is niet van ons", p.versie);
  const echt = keurZonderNet(p.kenmerk, w.u), fout = () => new NietEcht("De kopie van het programma in je opslag klopt niet", p.versie);
  if (echt.versie !== p.versie) throw fout();
  const open = (k: Pakket, hoort: string, naam: string): Open => {
    if (`sha256:${sha(k.index)}` !== hoort || !k.image.endsWith(`@${hoort}`)) throw fout();
    const lijst = JSON.parse(k.index) as { manifests?: { digest: string; platform?: { os: string; architecture: string } }[] };
    const m = sha(k.manifest), hier = lijst.manifests?.find((x) => x.platform?.os === "linux" && x.platform.architecture === "amd64");
    if (hier?.digest !== `sha256:${m}`) throw fout();
    const j = JSON.parse(k.manifest) as { mediaType?: string; config: { digest: string; size: number }; layers: { digest: string; size: number }[] };
    const deel = (x: { digest: string; size: number }): Deel => { const d = x.digest.replace(/^sha256:/, ""); if (!HEX.test(d) || !(x.size >= 0)) throw fout(); return { sha: d, size: x.size }; };
    return { naam: `${naam}:${p.versie}`, soort: j.mediaType ?? "application/vnd.oci.image.manifest.v1+json", manifest: { sha: m, size: Buffer.byteLength(k.manifest) }, config: deel(j.config), lagen: j.layers.map(deel) };
  };
  return { echt, server: open(p.server, echt.server, "eigen-cloud"), webserver: open(p.webserver, echt.webserver, "eigen-caddy") };
}

const alleDelen = (o: Ontleed) => [...new Map([o.server, o.webserver].flatMap((x) => [x.manifest, x.config, ...x.lagen]).map((d) => [d.sha, d])).values()];
/** Hoe groot het programma is. */
export const omvang = (o: Ontleed) => alleDelen(o).reduce((n, d) => n + d.size, 0);

/** De drie bestanden die van de losse delen een map maken die Docker inlaadt. `kopie` is een vaste naam, voor wie de versie niet weet. */
function dockerBestanden(o: Ontleed): Record<"index.json" | "manifest.json" | "oci-layout", string> {
  const pad = (d: Deel) => `blobs/sha256/${d.sha}`, namen = (x: Open) => [x.naam, x.naam.replace(/:.*/, ":kopie")], twee = [o.server, o.webserver];
  return {
    "oci-layout": LAYOUT,
    "index.json": JSON.stringify({ schemaVersion: 2, mediaType: "application/vnd.oci.image.index.v1+json", manifests: twee.flatMap((x) => namen(x).map((n) => ({
      mediaType: x.soort, digest: `sha256:${x.manifest.sha}`, size: x.manifest.size, platform: { os: "linux", architecture: "amd64" },
      annotations: { "io.containerd.image.name": `docker.io/library/${n}`, "org.opencontainers.image.ref.name": n.split(":")[1] } }))) }),
    "manifest.json": JSON.stringify(twee.map((x) => ({ Config: pad(x.config), RepoTags: namen(x), Layers: x.lagen.map(pad) }))),
  };
}

// ───────── Bewaren ─────────

/** Deze versie uit de registry, nagekeken. Het kenmerk zegt welke twee images erbij horen. `van` is de verwijzing waar je cloud mee draait. */
export async function samenstellen(versie: string, van: string, nu = Date.now()): Promise<Programma> {
  const w = waar(van);
  if (!w) throw new Error("geen uitgave van ons");
  const kenmerk = (await haalKenmerk(w.u, versie)) ?? {}, echt = keurZonderNet(kenmerk, w.u), image = (naam: string, digest: string) => `${w.u.voor}${naam}@${digest}`;
  const pak = async (image: string): Promise<Pakket> => {
    const index = (await toBuffer(await haalStuk(image, "manifests", image.split("@")[1]))).toString("utf8");
    const hier = (JSON.parse(index) as { manifests?: { digest: string; platform?: { os: string; architecture: string } }[] }).manifests?.find((x) => x.platform?.os === "linux" && x.platform.architecture === "amd64");
    if (!hier) throw new Error("er is geen versie voor Intel en AMD");
    return { image, index, manifest: (await toBuffer(await haalStuk(image, "manifests", hier.digest))).toString("utf8") };
  };
  const p: Programma = { v: 1, versie, at: nu, kenmerk, server: await pak(image(w.u.server, echt.server)), webserver: await pak(image(w.u.webserver, echt.webserver)) };
  ontleed(p);
  return p;
}

/** Geeft door wat er binnenkomt en houdt het laatste stuk vast tot de vingerafdruk klopt: zo komt een fout deel nooit helemaal aan. */
export function nagekeken(bron: AsyncIterable<Buffer>, d: Deel): Readable {
  return Readable.from((async function* () {
    const h = crypto.createHash("sha256"); let n = 0, vast: Buffer | null = null;
    for await (const c of bron) { h.update(c); n += c.length; if (vast?.length) yield vast; vast = c; }
    if (n !== d.size || h.digest("hex") !== d.sha) throw new Error("een deel van het programma kwam niet goed aan");
    if (vast?.length) yield vast;
  })(), { objectMode: false });
}

/** Waar een deel vandaan komt: de registry, of anders een andere opslagplaats van jezelf. Zonder `image` gaat het om de code. */
export type Bron = (d: Deel, image: string | null) => Promise<AsyncIterable<Buffer>>;
export const bronnen = (stores: ObjectStore[], code?: Buffer): Bron => async (d, image) => {
  const elders = async (e: unknown) => {
    for (const s of stores) { const r = await s.get(image ? BLOBS + d.sha : codeSleutel(d)).catch(() => null); if (r) return r as AsyncIterable<Buffer>; }
    throw e;
  };
  if (!image) return code ? Readable.from([code]) as AsyncIterable<Buffer> : elders(new Error("de code is nu niet op te halen"));
  return haalStuk(image, "blobs", `sha256:${d.sha}`).then((b) => b as AsyncIterable<Buffer>, elders);
};

/** De code waar een versie uit gemaakt is, zoals GitHub hem als één bestand geeft. Tests zetten er een eigen adres voor in de plaats. */
export async function haalCode(p: Programma): Promise<{ code: Deel; inhoud: Buffer }> {
  const w = waar(p.server.image)!, r = await request(`${process.env.EIGEN_CODE || "https://codeload.github.com"}/${w.u.github.repo}/tar.gz/${ontleed(p).echt.commit}`, { headersTimeout: 30_000, bodyTimeout: 60_000 });
  if (r.statusCode !== 200) { await r.body.dump(); throw new Error(`GitHub antwoordt ${r.statusCode} voor de code`); }
  const inhoud = Buffer.from(await r.body.arrayBuffer());
  return { code: { sha: sha(inhoud), size: inhoud.length }, inhoud };
}

/** Zet deze versie in één opslagplaats. Eerst alle delen, dan pas de lijst: halverwege gestopt geldt de vorige nog. `tussen` geeft ruimte aan ander werk. */
export async function zetIn(store: ObjectStore, p: Programma, bron: Bron, tussen: () => Promise<void> = async () => {}): Promise<void> {
  const o = ontleed(p), al = new Map((await store.list(BLOBS)).map((x) => [x.key.slice(BLOBS.length), x.size]));
  const tekst = new Map([[o.server.manifest.sha, p.server.manifest], [o.webserver.manifest.sha, p.webserver.manifest]]);
  // Een deel dat in allebei zit komt uit het pakket van de server.
  const van = new Map([[o.webserver, p.webserver.image] as const, [o.server, p.server.image] as const].flatMap(([x, image]) => [x.config, ...x.lagen].map((d) => [d.sha, image] as const)));
  for (const d of alleDelen(o)) {
    if (al.get(d.sha) === d.size) continue;
    await tussen();
    const t = tekst.get(d.sha);
    await store.put(BLOBS + d.sha, t ? Buffer.from(t) : nagekeken(await bron(d, van.get(d.sha)!), d), d.size);
  }
  if (p.code && !(await store.list(CODE)).some((x) => x.key === codeSleutel(p.code!) && x.size === p.code!.size)) { await tussen(); await store.put(codeSleutel(p.code), nagekeken(await bron(p.code, null), p.code), p.code.size); }
  for (const [naam, inhoud] of Object.entries(dockerBestanden(o))) await store.put(PROGRAMMA + naam, Buffer.from(inhoud));
  await store.put(NU, Buffer.from(JSON.stringify(p)));
}

// ───────── Lezen ─────────

/** Wat er in deze opslagplaats staat, nagekeken. null: niets, of iets wat niet klopt. Een storing is een fout. */
export async function leesKopie(store: ObjectStore): Promise<Programma | null> {
  const b = await store.getBuffer(NU);
  if (!b) return null;
  try { const p = JSON.parse(b.toString("utf8")) as Programma; ontleed(p); return p; } catch { return null; }
}
/** Staan alle delen er nog? */
export async function compleet(store: ObjectStore, p: Programma): Promise<boolean> {
  const al = new Map((await store.list(PROGRAMMA)).map((x) => [x.key, x.size]));
  return alleDelen(ontleed(p)).every((d) => al.get(BLOBS + d.sha) === d.size) && (!p.code || al.get(codeSleutel(p.code)) === p.code.size) && LOS.every((n) => al.has(PROGRAMMA + n));
}
export const codeSleutel = (d: Deel) => `${CODE}${d.sha}.tar.gz`;
/** Alles wat bij deze versie hoort: voor de kopie thuis, en om te weten wat weg mag. */
export const sleutelsVan = (p: Programma) => new Set([NU, ...LOS.map((n) => PROGRAMMA + n), ...alleDelen(ontleed(p)).map((d) => BLOBS + d.sha), ...(p.code ? [codeSleutel(p.code)] : [])]);

/** Dit bestand krijgt bij een volgende versie een andere inhoud onder dezelfde naam. De delen en de code niet: die heten naar hun vingerafdruk. */
export const wisselt = (key: string) => key.startsWith(PROGRAMMA) && !key.startsWith(BLOBS) && !key.startsWith(CODE);

const hooguit = <T>(ms: number, p: Promise<T>): Promise<T | null> => { let t: NodeJS.Timeout; return Promise.race([p.catch(() => null), new Promise<null>((r) => { t = setTimeout(() => r(null), ms); })]).finally(() => clearTimeout(t)); };
/** De laatst gemaakte kopie in je opslagplaatsen: na teruggaan naar een oudere versie is dat die. Een opslagplaats die niet antwoordt slaan we over. */
export async function zoekKopie(stores: ObjectStore[], stil?: (naam: string) => boolean): Promise<{ p: Programma; store: ObjectStore } | null> {
  const lijst = opVolgorde(stores.filter((s) => s.presignGet), stil);
  const uit = (await Promise.all(lijst.map(async (store) => { const p = await hooguit(15_000, leesKopie(store)); return p ? { p, store } : null; }))).filter((x) => x !== null);
  return uit.sort((a, b) => b.p.at - a.p.at)[0] ?? null;
}

// ───────── Een server ermee beginnen ─────────

/** Hoe een nieuwe server het programma uit je eigen opslag haalt: een script met tijdelijke links, en de vingerafdruk van dat script. */
export interface Kopie { url: string; sha: string; app: string; caddy: string; versie: string }

/** Haalt elk deel op, kijkt de vingerafdruk na en laadt alles in Docker. Stopt bij het eerste dat niet klopt. */
export function laadScript(p: Programma, link: (sleutel: string) => string): string {
  const o = ontleed(p), veilig = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;
  return `#!/bin/bash
# Eigen Cloud ${p.versie}, uit je eigen opslag
set -euo pipefail
[ "$(uname -m)" = x86_64 ] || { echo "De kopie in je opslag is er alleen voor Intel en AMD" >&2; exit 1; }
MAP=$(mktemp -d -p /var/tmp); trap 'rm -rf "$MAP"' EXIT
mkdir -p "$MAP/blobs/sha256"; cd "$MAP"
haal() { curl -fsSL --retry 5 -o "blobs/sha256/$1" "$2" && echo "$1  blobs/sha256/$1" | sha256sum -c --quiet -; }
${alleDelen(o).map((d) => `haal ${d.sha} ${veilig(link(BLOBS + d.sha))}`).join("\n")}
${Object.entries(dockerBestanden(o)).map(([n, t]) => `printf '%s' ${veilig(t)} > ${n}`).join("\n")}
tar -cf - oci-layout index.json manifest.json blobs | docker load
`;
}

/** Zet het script klaar in `via`, de opslag waar de nieuwe server zijn instellingen haalt. null: er is nog geen kopie. */
export async function zetKlaar(stores: ObjectStore[], via: ObjectStore, nodeId: string, stil?: (naam: string) => boolean): Promise<Kopie | null> {
  const k = await zoekKopie(stores, stil);
  if (!k) return null;
  const o = ontleed(k.p), script = Buffer.from(laadScript(k.p, (s) => k.store.presignGet(s, 7200))), key = `bootstrap/${nodeId}.sh`;
  await via.put(key, script);
  return { url: via.presignGet(key, 7200), sha: sha(script), app: o.server.naam, caddy: o.webserver.naam, versie: k.p.versie };
}

/** De opdracht voor in een opstartscript: haalt het script op, kijkt het na en voert het uit. Geeft een fout als er iets niet klopt. */
export const kopieOpdracht = (k: Kopie) => `{ P=$(mktemp) && curl -fsSL --retry 5 -o "$P" '${k.url.replace(/'/g, "%27")}' && echo "${k.sha}  $P" | sha256sum -c --quiet - && bash "$P"; }`;
/** Laat docker-compose.yml de kopie gebruiken in plaats van de registry. Dezelfde regels als het bijwerken (cloudinit.ts). */
export const naarKopie = (k: Kopie, bestand = "/opt/eigen/docker-compose.yml") => `sed -i -E -e 's|^(    image: ).*(  # eigen-app)$|\\1${k.app}\\2|' -e 's|^(    image: ).*(  # eigen-caddy)$|\\1${k.caddy}\\2|' ${bestand}`;
