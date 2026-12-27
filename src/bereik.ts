import fs from "node:fs";
import type { FastifyReply, FastifyRequest } from "fastify";

/** Bestand serveren met Range-ondersteuning (nodig om video's te kunnen spoelen). */
export function sendFileRange(req: FastifyRequest, reply: FastifyReply, file: string, mime: string, cache = "private, max-age=31536000, immutable") {
  const size = fs.statSync(file).size;
  reply.header("Accept-Ranges", "bytes").header("Content-Type", mime).header("Cache-Control", cache);
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  if (req.headers.range && !m) return reply.code(416).header("Content-Range", `bytes */${size}`).send();
  if (m) {
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if ((!m[1] && Number(m[2]) <= 0) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) return reply.code(416).header("Content-Range", `bytes */${size}`).send();
    reply.code(206).header("Content-Range", `bytes ${start}-${end}/${size}`).header("Content-Length", end - start + 1);
    return reply.send(fs.createReadStream(file, { start, end }));
  }
  reply.header("Content-Length", size);
  return reply.send(fs.createReadStream(file));
}
