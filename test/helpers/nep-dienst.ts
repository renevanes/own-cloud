/** Een nagebootste aanbieder (Eigen Cloud Dienst) voor de proeven van de console in de app: huisstijl, inloggen en een hulpvraag. */
import http from "node:http";

/** Een klein plaatje met bytes die als tekst stukgaan. */
export const LOGO = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe, 0x80]);

export async function nepDienst() {
  const gevraagd: { pad: string; taal?: string; sleutel?: string; body: any }[] = [];
  const server = http.createServer(async (req, res) => {
    let t = "";
    for await (const d of req) t += d;
    const pad = `${req.method} ${req.url}`, body = t ? JSON.parse(t) : null;
    gevraagd.push({ pad, taal: req.headers["x-taal"] as string, sleutel: req.headers.authorization, body });
    const json = (x: unknown, status = 200) => { res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(x)); };
    if (pad === "GET /v1/info") return json({ name: "Proefaanbieder", bundles: [], brand: { name: "Proefaanbieder", accentColor: "#123456", logoUrl: "/v1/brand/logo" } });
    if (pad === "GET /v1/brand/logo") return void res.writeHead(200, { "content-type": "image/png" }).end(LOGO);
    if (pad === "POST /v1/auth/start") return json({ ok: true });
    if (pad === "POST /v1/auth/verify") return body.code === "123456" ? json({ token: "proefsleutel" }) : json({ error: "Deze code klopt niet" }, 400);
    if (pad === "GET /v1/tickets" && req.headers.authorization === "Bearer proefsleutel") return json({ tickets: [{ id: "vraag-1", subject: "Hoe werkt dit?" }] });
    json({ error: "Onbekend" }, 404);
  });
  const poort = await new Promise<number>((ok) => server.listen(0, "127.0.0.1", () => ok((server.address() as { port: number }).port)));
  return { poort, url: `http://127.0.0.1:${poort}`, gevraagd, close: () => new Promise<void>((ok) => { server.close(() => ok()); server.closeAllConnections(); }) };
}
