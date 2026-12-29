/**
 * Een nagebootste registry en een nagebootst GitHub met uitgaven van Eigen Cloud, ondertekend met de echte scripts (scripts/echtheid.mjs en
 * scripts/echt-ondertekenen.sh) en een weggooisleutel. Zet EIGEN_REGISTRY en EIGEN_GITHUB_PAS, en de controle aan.
 */
import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { gzipSync } from "node:zlib";

export const NAAM = "ghcr.io/renevanes", COMMIT = "c".repeat(40);
const BESTAND = "renevanes/own-cloud/.github/workflows/ci.yml@refs/heads/main";
const sha = (b: Buffer | string) => `sha256:${crypto.createHash("sha256").update(b).digest("hex")}`;
const b64 = (x: unknown) => Buffer.from(JSON.stringify(x)).toString("base64url");

/** Een zelfgemaakte sleutel met certificaat, in dezelfde vorm als ANDROID_SLEUTEL. */
export function maakSleutel(map: string, naam: string) {
  const pem = path.join(map, `${naam}.pem`), cert = path.join(map, `${naam}.crt`), der = path.join(map, `${naam}.pk8`);
  const doe = (...a: string[]) => { const r = spawnSync("openssl", a, { encoding: "utf8" }); if (r.status) throw new Error(r.stderr); };
  doe("req", "-x509", "-newkey", "rsa:4096", "-nodes", "-keyout", pem, "-out", cert, "-days", "2", "-subj", "/CN=proef");
  doe("pkcs8", "-topk8", "-nocrypt", "-in", pem, "-outform", "DER", "-out", der);
  const { n, e } = new crypto.X509Certificate(fs.readFileSync(cert)).publicKey.export({ format: "jwk" }) as { n: string; e: string };
  return { cert, geheim: fs.readFileSync(der).toString("base64"), open: { n, e } };
}
export type Sleutel = ReturnType<typeof maakSleutel>;

export async function uitgaven() {
  const map = fs.mkdtempSync(path.join(os.tmpdir(), "uitgaven-")), paar = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const st = { /** De registry antwoordt niet meer goed. */ stuk: false, /** GitHub geeft zijn sleutels niet. */ github: true, /** Wat er in een nieuw pasje anders is. */ pas: {} as Record<string, unknown>, vragen: 0 };
  const manifesten = new Map<string, Buffer>(), blobs = new Map<string, Buffer>();
  const srv = http.createServer((q, s) => {
    const u = new URL(q.url!, "http://x"), stuur = (code: number, b: Buffer | string = "", kop = {}) => { s.writeHead(code, kop); s.end(b); };
    const json = (x: unknown) => stuur(200, JSON.stringify(x), { "content-type": "application/json" });
    if (u.pathname === "/.well-known/jwks") return st.github ? json({ keys: [{ ...paar.publicKey.export({ format: "jwk" }), kid: "g1", alg: "RS256", use: "sig" }] }) : stuur(503);
    if (u.pathname === "/pasje") {
      const t = Math.floor(Date.now() / 1000), d = `${b64({ alg: "RS256", kid: "g1" })}.${b64({ iss: process.env.EIGEN_GITHUB_PAS, aud: u.searchParams.get("audience"), iat: t, nbf: t, exp: t + 300, jti: crypto.randomUUID(), repository: "renevanes/own-cloud", repository_id: "1132910077", ref: "refs/heads/main", workflow_ref: BESTAND, job_workflow_ref: BESTAND, event_name: "push", ...st.pas })}`;
      return json({ value: `${d}.${crypto.sign("sha256", Buffer.from(d), paar.privateKey).toString("base64url")}` });
    }
    if (u.pathname === `/renevanes/own-cloud/tar.gz/${COMMIT}`) return st.github ? stuur(200, "de code") : stuur(503);
    if (u.pathname === "/token") return json({ token: "anoniem" });
    st.vragen++;
    if (st.stuk) return stuur(502);
    if (q.headers.authorization !== "Bearer anoniem") return stuur(401, "", { "www-authenticate": `Bearer realm="${basis}/token",service="ghcr.io",scope="repository:x:pull"` });
    const m = /^\/v2\/(.+)\/(manifests|blobs)\/([^/]+)$/.exec(u.pathname), b = m && (m[2] === "blobs" ? blobs.get(m[3]) : manifesten.get(`${m[1]}:${m[3]}`));
    return b ? stuur(200, b, { "docker-content-digest": sha(b) }) : stuur(404);
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const basis = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  Object.assign(process.env, { EIGEN_REGISTRY: basis, EIGEN_GITHUB_PAS: basis, EIGEN_CODE: basis }); delete process.env.EIGEN_ECHTHEID;

  const zet = (repo: string, tag: string, x: unknown) => { const b = Buffer.from(JSON.stringify(x)); manifesten.set(`${repo}:${tag}`, b); manifesten.set(`${repo}:${sha(b)}`, b); return sha(b); };
  /** Een echte laag met één bestand erin, zodat Docker het pakket ook kan inladen. */
  function laag(bestand: string, inhoud: string) {
    const m = path.join(map, "laag"); fs.rmSync(m, { recursive: true, force: true }); fs.mkdirSync(m); fs.writeFileSync(path.join(m, bestand), inhoud);
    const tar = spawnSync("tar", ["--sort=name", "--mtime=@0", "--owner=0", "--group=0", "--numeric-owner", "-cf", "-", "-C", m, bestand]).stdout, gz = gzipSync(tar);
    blobs.set(sha(gz), gz);
    return { diff: sha(tar), deel: { mediaType: "application/vnd.oci.image.layer.v1.tar+gzip", digest: sha(gz), size: gz.length } };
  }
  /** Een pakket in de registry, met de namen `v<versie>` en wat erbij hoort: één laag die nooit verandert en één van deze versie. */
  function pakket(naam: string, versie: string, tags: string[] = [], extra = "") {
    const lagen = [laag("vast", naam), laag("versie", versie + extra)];
    const cfg = Buffer.from(JSON.stringify({ architecture: "amd64", os: "linux", config: { Labels: { "org.opencontainers.image.version": versie } }, rootfs: { type: "layers", diff_ids: lagen.map((l) => l.diff) }, extra })); blobs.set(sha(cfg), cfg);
    const repo = `renevanes/${naam}`, sub = zet(repo, `sub-${versie}${extra}`, { schemaVersion: 2, mediaType: "application/vnd.oci.image.manifest.v1+json", config: { mediaType: "application/vnd.oci.image.config.v1+json", digest: sha(cfg), size: cfg.length }, layers: lagen.map((l) => l.deel) });
    const x = { manifests: [{ digest: sub, platform: { os: "linux", architecture: "amd64" } }], annotations: { "org.opencontainers.image.version": versie, "org.opencontainers.image.revision": COMMIT } };
    for (const t of [`v${versie}`, ...tags]) zet(repo, t, x);
    return `${NAAM}/${naam}@${sha(Buffer.from(JSON.stringify(x)))}`;
  }
  const draai = (args: string[], env: Record<string, string> = {}) => new Promise<{ code: number | null; uit: string }>((klaar) => {
    const p = spawn(args[0], args.slice(1), { env: { ...process.env, NOGEENS_WACHT: "0", ...env } }); let uit = "";
    p.stdout.on("data", (d) => (uit += d)); p.stderr.on("data", (d) => (uit += d)); p.on("close", (code) => klaar({ code, uit }));
  });
  /** Zoals de taak "onderteken": geeft de annotaties terug die bij de versie komen te staan. */
  async function onderteken(versie: string, sleutel: Sleutel | null, o: { pasje?: boolean } = {}) {
    const m = path.join(map, versie); let uit = "";
    const stap = async (args: string[], env?: Record<string, string>) => { const r = await draai(args, env); uit += r.uit; if (r.code) throw new Error(r.uit); };
    fs.rmSync(m, { recursive: true, force: true });
    await stap(["node", "scripts/echtheid.mjs", "tekst", NAAM, versie, COMMIT, m]);
    await stap(["bash", "scripts/echt-ondertekenen.sh", m], { ANDROID_SLEUTEL: sleutel?.geheim ?? "", ...(sleutel ? { EIGEN_CERTIFICAAT: sleutel.cert } : {}) });
    await stap(["node", "scripts/echtheid.mjs", "pasje", m], o.pasje === false ? {} : { ACTIONS_ID_TOKEN_REQUEST_URL: `${basis}/pasje?x=1`, ACTIONS_ID_TOKEN_REQUEST_TOKEN: "t" });
    await stap(["node", "scripts/echtheid.mjs", "bundel", m]);
    return { a: (JSON.parse(fs.readFileSync(path.join(m, "annotaties.json"), "utf8")) as { $manifest: Record<string, string> }).$manifest, uit };
  }
  const plaats = (versie: string, a: Record<string, string> | undefined) => (a ? void zet("renevanes/eigen-cloud", `echt-${versie}`, { annotations: a }) : void manifesten.delete(`renevanes/eigen-cloud:echt-${versie}`));
  /** Een hele uitgave: beide pakketten, het kenmerk erbij, en als nieuwste. */
  async function geefUit(versie: string, sleutel: Sleutel | null, o: { pasje?: boolean; tags?: string[]; extra?: string } = {}) {
    const tags = o.tags ?? ["latest"], image = pakket("eigen-cloud", versie, tags, o.extra), caddyImage = pakket("eigen-caddy", versie, tags, o.extra);
    const k = await onderteken(versie, sleutel, o); plaats(versie, k.a);
    return { version: versie, image, caddyImage, ...k };
  }
  return { st, map, basis, blobs, pakket, onderteken, plaats, geefUit, draai, dicht: () => { srv.closeAllConnections(); srv.close(); fs.rmSync(map, { recursive: true, force: true }); } };
}
