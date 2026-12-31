/**
 * Een heel kleine S3-nepserver (path-style, zonder handtekeningcontrole) voor tests van de beheerconsole:
 * buckets aanmaken/verwijderen, versiebeheer, object-lock (GOVERNANCE en COMPLIANCE) en ListObjectVersions.
 */
import crypto from "node:crypto";
import http from "node:http";

type Version = { id: string; body: Buffer | null; lockedUntil: number; /** Een slot dat niemand kan openen (COMPLIANCE). */ vast?: boolean; klasse?: string; at?: number; /** Vanaf dan is het uit het archief te lezen. */ terug?: number };
type Bucket = { lock: boolean; versioning: boolean; retentionDays: number; objects: Map<string, Version[]> };
const dicht = (v: Version) => v.klasse === "GLACIER" && (v.terug === undefined || v.terug > Date.now());
/** Zoals bij Scaleway: vanuit deze klassen kan een kopie alleen naar iets wat even koud of kouder is. Welke fout ze dan precies geven staat niet in hun uitleg. */
const KOUD: Record<string, number> = { ONEZONE_IA: 1, GLACIER: 2 };
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Welk recht dit verzoek nodig heeft, zoals in een beleid staat. */
function actie(m: string, key: string, q: URLSearchParams): string {
  if (!key) return `s3:${m === "DELETE" ? "DeleteBucket" : q.has("versioning") ? `${m === "PUT" ? "Put" : "Get"}BucketVersioning` : q.has("object-lock") ? `${m === "PUT" ? "Put" : "Get"}BucketObjectLockConfiguration` : q.has("versions") ? "ListBucketVersions" : m === "PUT" ? "CreateBucket" : "ListBucket"}`;
  const v = q.has("versionId") ? "Version" : "";
  return `s3:${m === "DELETE" ? `DeleteObject${v}` : m === "PUT" ? (q.has("retention") ? "PutObjectRetention" : "PutObject") : m === "POST" ? "RestoreObject" : `GetObject${v}`}`;
}

export function fakeS3() {
  const buckets = new Map<string, Bucket>();
  let n = 0;
  /** `hangt`: geen antwoord geven, zoals bij een storing. `ingetrokken`: toegangssleutels die niet meer werken.
   *  `bestandMs`: zo lang duurt het voordat een bestand (mail, foto) is aangenomen. Wijzigingen in de database gaan gewoon door.
   *  `traag`: waar hij met dit verzoek op wacht. */
  const st = { /** Wat een sleutel mag (uit fake-servers.ts); undefined: die sleutel is er niet. */ mag: null as null | ((sleutel: string, actie: string, bucket: string) => boolean | undefined), /** Wie wat deed: "PUT bucket sleutel". */ wie: new Set<string>(), hangt: false, /** Mag een gewoon slot meteen een slot worden dat niemand kan openen? Niet elke aanbieder doet dat. */ slotRuil: false, /** Buckets die een slot per bestand weigeren, zoals een aanbieder zonder object-lock. */ geenSlot: new Set<string>(), /** Buckets die oude versies niet laten zien. */ geenVersies: new Set<string>(), /** Buckets waar de sleutel mag lezen en toevoegen, maar niets wissen. */ nietWissen: new Set<string>(), /** Wie daar toch mag wissen: de sleutel van de eigenaar. */ eigenaar: new Set<string>(), /** Zoveel oude versies per antwoord op ListObjectVersions. */ versiesPerBlad: 1000, bestandMs: 0, /** Zo lang duurt het voordat iets uit het archief te lezen is. */ terugMs: 0, ingetrokken: new Set<string>(), traag: (_methode: string, _bucket: string, _key: string): Promise<void> | null => null,
    /** Alleen schrijven als er nog staat wat je las: `goed`, `negeert` (schrijft altijd, zoals een aanbieder die het niet kent) of `los` (kijkt wel, maar twee tegelijk lukken allebei). */
    voorwaarde: "goed" as "goed" | "negeert" | "los", /** Wil het merk zonder aanhalingstekens. */ kaal: false };
  const merk = (b: Buffer) => crypto.createHash("md5").update(b).digest("hex");
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (d) => chunks.push(d));
    req.on("end", async () => {
      const [, naam = "", ...pad] = decodeURIComponent(new URL(req.url!, "http://x").pathname).split("/"), wacht = st.traag(req.method!, naam, pad.join("/"));
      if (wacht) await wacht;
      if (st.hangt) return void setTimeout(() => req.destroy(), 8000);
      const u = new URL(req.url!, "http://x");
      const [, bucketName, ...rest] = decodeURIComponent(u.pathname).split("/");
      const key = rest.join("/");
      const body = Buffer.concat(chunks);
      const send = (s: number, xml = "") => { res.writeHead(s, { "content-type": "application/xml" }); res.end(xml); };
      const err = (s: number, code: string) => send(s, `<Error><Code>${code}</Code></Error>`);
      const wie = /Credential=([^/]+)/.exec(`${req.headers.authorization ?? ""} ${u.searchParams.get("X-Amz-Credential") ? `Credential=${u.searchParams.get("X-Amz-Credential")}` : ""}`)?.[1];
      if (wie) st.wie.add(`${req.method} ${bucketName} ${wie}`);
      if (wie && st.ingetrokken.has(wie)) return err(403, "InvalidAccessKeyId");
      if (st.mag && bucketName) { const mag = st.mag(wie ?? "", actie(req.method!, key, u.searchParams), bucketName); if (!mag) return err(403, mag === undefined ? "InvalidAccessKeyId" : "AccessDenied"); }
      if (!bucketName) return send(200, `<ListAllMyBucketsResult><Buckets>${[...buckets.keys()].map((b) => `<Bucket><Name>${b}</Name></Bucket>`).join("")}</Buckets></ListAllMyBucketsResult>`);
      const b = buckets.get(bucketName);
      if (!key) {
        if (req.method === "HEAD") return send(b ? 200 : 404);
        if (req.method === "PUT" && u.searchParams.has("versioning")) { if (!b) return err(404, "NoSuchBucket"); b.versioning = /Enabled/.test(body.toString()); return send(200); }
        if (req.method === "PUT" && u.searchParams.has("object-lock")) {
          if (!b) return err(404, "NoSuchBucket");
          if (!b.lock) return err(409, "InvalidBucketState");
          b.retentionDays = Number(/<Days>(\d+)<\/Days>/.exec(body.toString())?.[1] ?? 0);
          return send(200);
        }
        if (req.method === "PUT") {
          if (b) return err(409, "BucketAlreadyOwnedByYou");
          const lock = req.headers["x-amz-bucket-object-lock-enabled"] === "true";
          buckets.set(bucketName, { lock, versioning: lock, retentionDays: 0, objects: new Map() });
          return send(200);
        }
        if (!b) return err(404, "NoSuchBucket");
        if (req.method === "GET" && u.searchParams.get("list-type") === "2") {
          const pfx = u.searchParams.get("prefix") ?? "";
          const items = [...b.objects].filter(([k, vs]) => k.startsWith(pfx) && k > (u.searchParams.get("start-after") ?? "") && vs[vs.length - 1]?.body).sort(([x], [y]) => (x < y ? -1 : 1)).slice(0, Number(u.searchParams.get("max-keys") ?? Infinity)).map(([k, vs]) => `<Contents><Key>${esc(k)}</Key><Size>${vs[vs.length - 1].body!.length}</Size><StorageClass>${vs[vs.length - 1].klasse ?? "STANDARD"}</StorageClass><LastModified>${new Date(vs[vs.length - 1].at ?? Date.now()).toISOString()}</LastModified></Contents>`);
          return send(200, `<ListBucketResult>${items.join("")}<IsTruncated>false</IsTruncated></ListBucketResult>`);
        }
        if (req.method === "GET" && u.searchParams.has("object-lock")) return b.lock ? send(200, `<ObjectLockConfiguration><ObjectLockEnabled>Enabled</ObjectLockEnabled>${b.retentionDays ? `<Rule><DefaultRetention><Mode>GOVERNANCE</Mode><Days>${b.retentionDays}</Days></DefaultRetention></Rule>` : ""}</ObjectLockConfiguration>`) : err(404, "ObjectLockConfigurationNotFoundError");
        if (req.method === "GET" && u.searchParams.has("versioning")) return send(200, `<VersioningConfiguration>${b.versioning ? "<Status>Enabled</Status>" : ""}</VersioningConfiguration>`);
        if (req.method === "GET" && u.searchParams.has("versions")) {
          if (st.geenVersies.has(bucketName)) return err(501, "NotImplemented");
          const vanaf = u.searchParams.get("key-marker"), na = u.searchParams.get("version-id-marker"), alle = [...b.objects].filter(([k]) => k.startsWith(u.searchParams.get("prefix") ?? "")).sort(([x], [y]) => (x < y ? -1 : 1)).flatMap(([k, vs]) => vs.map((v, i) => ({ k, v, nu: i === vs.length - 1 })).reverse());
          const begin = vanaf ? alle.findIndex((x) => x.k > vanaf || (x.k === vanaf && x.v.id === na)) : 0, van = begin < 0 ? alle.length : begin + Number(alle[begin]?.k === vanaf), blad = alle.slice(van, van + Math.min(st.versiesPerBlad, Number(u.searchParams.get("max-keys") ?? Infinity))), meer = van + blad.length < alle.length;
          const items = blad.map(({ k, v, nu }) => { const kop = `<Key>${esc(k)}</Key><VersionId>${v.id}</VersionId><IsLatest>${nu}</IsLatest><LastModified>${new Date(v.at ?? Date.now()).toISOString()}</LastModified>`; return v.body ? `<Version>${kop}<Size>${v.body.length}</Size><StorageClass>${v.klasse ?? "STANDARD"}</StorageClass></Version>` : `<DeleteMarker>${kop}</DeleteMarker>`; });
          return send(200, `<ListVersionsResult><IsTruncated>${meer}</IsTruncated>${meer ? `<NextKeyMarker>${blad.at(-1)!.k}</NextKeyMarker><NextVersionIdMarker>${blad.at(-1)!.v.id}</NextVersionIdMarker>` : ""}${items.join("")}</ListVersionsResult>`);
        }
        if (req.method === "DELETE") {
          if ([...b.objects.values()].some((vs) => vs.length)) return err(409, "BucketNotEmpty");
          buckets.delete(bucketName);
          return send(204);
        }
        return err(400, "NotSupported");
      }
      if (!b) return err(404, "NoSuchBucket");
      const vs = b.objects.get(key) ?? [];
      const klasse = req.headers["x-amz-storage-class"] as string | undefined, bron = req.headers["x-amz-copy-source"] as string | undefined;
      const wil = Date.parse(String(req.headers["x-amz-object-lock-retain-until-date"] ?? "")) || 0;
      if (wil && (st.geenSlot.has(bucketName) || !b.lock)) return err(400, "InvalidRequest");
      const vast = wil > 0 && req.headers["x-amz-object-lock-mode"] === "COMPLIANCE";
      const slot = wil || (b.retentionDays ? Date.now() + b.retentionDays * 86400_000 : 0);
      if (req.method === "PUT" && bron) {
        const [pad2, welke] = bron.split("?versionId="), oud = buckets.get(pad2.split("/")[1])?.objects.get(decodeURIComponent(pad2.split("/").slice(2).join("/"))), o = welke ? oud?.find((x) => x.id === decodeURIComponent(welke)) : oud?.at(-1);
        if (!o?.body) return err(404, "NoSuchKey");
        if (dicht(o)) return err(403, "ObjectNotInActiveTierError");
        if ((KOUD[klasse ?? ""] ?? 0) < (KOUD[o.klasse ?? ""] ?? 0)) return err(400, "InvalidRequest");
        const v = { id: b.versioning ? `v${++n}` : "null", body: o.body, lockedUntil: slot, vast, klasse, at: Date.now() };
        b.objects.set(key, b.versioning ? [...vs, v] : [v]);
        return send(200, "<CopyObjectResult/>");
      }
      if (req.method === "PUT" && u.searchParams.has("retention")) {
        const o = u.searchParams.has("versionId") ? vs.find((x) => x.id === u.searchParams.get("versionId")) : vs.at(-1), tot = Date.parse(/<RetainUntilDate>([^<]+)/.exec(body.toString())?.[1] ?? ""), voorNiemand = /<Mode>COMPLIANCE</.test(body.toString());
        if (!o?.body) return err(404, "NoSuchKey");
        if (st.geenSlot.has(bucketName) || !b.lock || req.headers["content-md5"] !== crypto.createHash("md5").update(body).digest("base64") || !(tot > Date.now())) return err(400, "InvalidRequest");
        if (o.lockedUntil > Date.now() && (o.vast ? !voorNiemand || tot < o.lockedUntil : tot < o.lockedUntil || (voorNiemand && !st.slotRuil))) return err(403, "AccessDenied");
        o.lockedUntil = tot; o.vast = voorNiemand; return send(200);
      }
      if (req.method === "PUT" && st.bestandMs && /(^|\/)blobs\//.test(key)) return void setTimeout(zet, st.bestandMs);
      if (req.method === "PUT") return zet();
      function zet() {
        // Zoals het echte S3: een Content-MD5 moet kloppen, en is verplicht in een bucket met object-lock.
        const md5 = req.headers["content-md5"];
        if (md5 ? md5 !== crypto.createHash("md5").update(body).digest("base64") : b.lock) return err(400, "BadDigest");
        const v = { id: b.versioning ? `v${++n}` : "null", body, lockedUntil: slot, vast, klasse, at: Date.now() }, zetNeer = () => {
          b.objects.set(key, b.versioning ? [...(b.objects.get(key) ?? []), v] : [v]);
          res.writeHead(200, { etag: `"${merk(body)}"` }); res.end();
        };
        const als = req.headers["if-match"], nieuw = req.headers["if-none-match"];
        if (st.voorwaarde !== "negeert" && (als || nieuw)) {
          const er = b.objects.get(key)?.at(-1)?.body ?? null;
          if (nieuw ? er : !er || als !== (st.kaal ? merk(er) : `"${merk(er)}"`)) return err(er || nieuw ? 412 : 404, "PreconditionFailed");
          if (st.voorwaarde === "los") return void setTimeout(zetNeer, 15);
        }
        return zetNeer();
      }
      const cur = u.searchParams.has("versionId") && req.method !== "DELETE" ? vs.find((x) => x.id === u.searchParams.get("versionId")) : vs[vs.length - 1];
      if (req.method === "POST" && u.searchParams.has("restore")) { if (!cur?.body) return err(404, "NoSuchKey"); if ((cur.terug ?? 0) > Date.now()) return err(409, "RestoreAlreadyInProgress"); cur.terug = Date.now() + st.terugMs; return send(202); }
      if (req.method === "GET" && cur?.body && dicht(cur)) return err(403, "InvalidObjectState");
      // Een stuk vanaf het begin.
      const tot = req.method === "GET" && cur?.body ? /^bytes=0-(\d+)$/.exec(req.headers.range ?? "")?.[1] : undefined;
      if (tot) { res.writeHead(206); return void res.end(cur!.body!.subarray(0, Number(tot) + 1)); }
      if (req.method === "GET" || req.method === "HEAD") return cur?.body ? (res.writeHead(200, { etag: `"${merk(cur.body)}"`, "last-modified": new Date(cur.at ?? Date.now()).toUTCString(), ...(cur.lockedUntil ? { "x-amz-object-lock-mode": cur.vast ? "COMPLIANCE" : "GOVERNANCE", "x-amz-object-lock-retain-until-date": new Date(cur.lockedUntil).toISOString() } : {}) }), res.end(req.method === "GET" ? cur.body : undefined)) : err(404, "NoSuchKey");
      if (req.method === "DELETE") {
        if (st.nietWissen.has(bucketName) && !(wie && st.eigenaar.has(wie))) return err(403, "AccessDenied");
        const vid = u.searchParams.get("versionId");
        if (vid) {
          const v = vs.find((x) => x.id === vid);
          if (!v) return send(204);
          if (v.lockedUntil > Date.now() && (v.vast || req.headers["x-amz-bypass-governance-retention"] !== "true")) return err(403, "AccessDenied");
          b.objects.set(key, vs.filter((x) => x !== v));
          return send(204);
        }
        if (b.versioning) b.objects.set(key, [...vs, { id: `v${++n}`, body: null, lockedUntil: 0, at: Date.now() }]);
        else b.objects.delete(key);
        return send(204);
      }
      return err(400, "NotSupported");
    });
  });
  const listening = new Promise<number>((r) => server.listen(0, "127.0.0.1", () => r((server.address() as { port: number }).port)));
  return { buckets, st, listening, close: () => new Promise<void>((r) => server.close(() => r())) };
}
