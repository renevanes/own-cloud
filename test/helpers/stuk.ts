/** Een bestand sturen zoals een echte dienst: ook een stuk ervan, als daarom gevraagd wordt. */
import type http from "node:http";

/** `stukken` onthoudt om welke stukken gevraagd werd. */
export function stuurStuk(req: http.IncomingMessage, res: http.ServerResponse, inhoud: Buffer | string, soort: string, stukken?: string[]) {
  const data = Buffer.from(inhoud as string), wil = req.headers.range, m = /^bytes=(\d*)-(\d*)$/.exec(wil ?? ""); if (!wil || !m) return void res.writeHead(200, { "content-type": soort, "content-length": data.length, "accept-ranges": "bytes" }).end(data);
  stukken?.push(wil); const van = m[1] ? Number(m[1]) : Math.max(0, data.length - Number(m[2])), tot = m[1] && m[2] ? Math.min(Number(m[2]), data.length - 1) : data.length - 1;
  if (van >= data.length) return void res.writeHead(416, { "content-range": `bytes */${data.length}` }).end();
  res.writeHead(206, { "content-type": soort, "content-range": `bytes ${van}-${tot}/${data.length}`, "content-length": tot - van + 1 }).end(data.subarray(van, tot + 1));
}
