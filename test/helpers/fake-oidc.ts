/** Een nagebootste aanbieder van bedrijfsaccounts (OpenID Connect) op 127.0.0.1, met dezelfde regels als de echte: PKCE, eenmalige codes en een ondertekend bewijs. */
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";

export interface FakeOidc { url: string; claims: Record<string, unknown>; /** iets aan het bewijs verdraaien */ knoei: (inhoud: Record<string, unknown>) => Record<string, unknown>; /** met een andere sleutel ondertekenen */ vals: boolean; basic: boolean; verzoeken: string[]; nieuweSleutel(): void; log(url: string): { code: string; state: string; q: URLSearchParams }; close(): Promise<void> }
export async function fakeOidc(client = "app-1", geheim = "geheim-1"): Promise<FakeOidc> {
  let kid = "k1", paar = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }); const ander = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const codes = new Map<string, URLSearchParams>(), b64 = (x: unknown) => Buffer.from(JSON.stringify(x)).toString("base64url");
  const f = { claims: { sub: "s1" }, knoei: (x) => x, vals: false, basic: false, verzoeken: [] } as unknown as FakeOidc;
  const server = http.createServer(async (req, res) => {
    const stuk: Buffer[] = []; for await (const c of req) stuk.push(c as Buffer);
    const pad = new URL(req.url!, f.url).pathname, stuur = (o: unknown, code = 200) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(o)); }; f.verzoeken.push(`${req.method} ${pad}`);
    if (pad === "/.well-known/openid-configuration") return stuur({ issuer: f.url, authorization_endpoint: `${f.url}/in`, token_endpoint: `${f.url}/token`, jwks_uri: `${f.url}/keys`, token_endpoint_auth_methods_supported: [f.basic ? "client_secret_basic" : "client_secret_post"] });
    if (pad === "/keys") return stuur({ keys: [{ ...paar.publicKey.export({ format: "jwk" }), kid, use: "sig", alg: "RS256" }] });
    // De inlogpagina in een browser: die is meteen "ingelogd" en stuurt terug.
    if (pad === "/in") { const { code, state, q } = f.log(`${f.url}${req.url}`); res.writeHead(302, { Location: `${q.get("redirect_uri")}?${new URLSearchParams({ code, state })}` }); return res.end(); }
    if (pad !== "/token") return stuur({}, 404);
    const b = new URLSearchParams(Buffer.concat(stuk).toString()), q = codes.get(b.get("code") ?? ""); codes.delete(b.get("code") ?? "");
    const [i, g] = f.basic ? Buffer.from((req.headers.authorization ?? "").replace("Basic ", ""), "base64").toString().split(":") : [b.get("client_id"), b.get("client_secret")];
    if (i !== client || g !== geheim) return stuur({ error: "invalid_client" }, 401);
    if (!q || q.get("redirect_uri") !== b.get("redirect_uri") || crypto.createHash("sha256").update(b.get("code_verifier") ?? "").digest("base64url") !== q.get("code_challenge")) return stuur({ error: "invalid_grant" }, 400);
    const t = Math.floor(Date.now() / 1000), data = `${b64({ alg: "RS256", kid })}.${b64(f.knoei({ iss: f.url, aud: client, iat: t, exp: t + 300, nonce: q.get("nonce"), ...f.claims }))}`;
    stuur({ token_type: "Bearer", id_token: `${data}.${crypto.sign("sha256", Buffer.from(data), (f.vals ? ander : paar).privateKey).toString("base64url")}` });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  f.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  f.nieuweSleutel = () => { paar = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }); kid += "n"; };
  f.log = (url) => { const q = new URL(url).searchParams, code = crypto.randomBytes(12).toString("hex"); codes.set(code, q); return { code, state: q.get("state")!, q }; };
  f.close = () => new Promise<void>((r) => { server.closeAllConnections(); server.close(() => r()); });
  return f;
}
