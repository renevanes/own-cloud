/**
 * Kleine MIME-lezer voor IMAP: deelt een ruw bericht op in delen (met hun plek in de buffer), zodat de server
 * BODYSTRUCTURE kan geven en BODY[1.2], BODY[HEADER.FIELDS (...)] enz. precies uit het origineel kan knippen.
 * Er wordt niets gedecodeerd: IMAP geeft de delen zoals ze in het bericht staan.
 */

export interface Part {
  /** Begin van de kopregels, begin van de inhoud, einde van de inhoud (offsets in het hele bericht). */
  start: number; bodyStart: number; end: number;
  headers: { name: string; value: string; raw: string }[];
  type: string; subtype: string; params: Record<string, string>;
  children: Part[];
  /** Bij message/rfc822: het ingesloten bericht. */
  message?: Part;
}

const MAX_DEPTH = 20;

function headerEnd(buf: Buffer, from: number, to: number): { headerStop: number; bodyStart: number } {
  for (let i = from; i < to; i++) {
    if (buf[i] !== 10) continue;
    // Lege regel: "\n\n" of "\n\r\n".
    if (buf[i + 1] === 10 && i + 1 < to) return { headerStop: i + 1, bodyStart: i + 2 };
    if (buf[i + 1] === 13 && buf[i + 2] === 10 && i + 2 < to) return { headerStop: i + 1, bodyStart: i + 3 };
  }
  // Ook een bericht dat met een lege regel begint.
  if (buf[from] === 13 && buf[from + 1] === 10) return { headerStop: from, bodyStart: from + 2 };
  if (buf[from] === 10) return { headerStop: from, bodyStart: from + 1 };
  return { headerStop: to, bodyStart: to };
}

export function parseHeaders(text: string) {
  const out: { name: string; value: string; raw: string }[] = [];
  const lines = text.split(/(?<=\n)/);
  for (const line of lines) {
    if (/^[ \t]/.test(line) && out.length) { const h = out[out.length - 1]; h.raw += line; h.value += " " + line.trim(); continue; }
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    out.push({ name: line.slice(0, colon).trim().toLowerCase(), value: line.slice(colon + 1).trim(), raw: line });
  }
  return out;
}

/** "text/plain; charset=utf-8; name="a b.txt"" → type, subtype en parameters (kleine letters voor de namen). */
export function parseContentType(value: string | undefined) {
  const [main, ...rest] = splitParams(value ?? "");
  const [type, subtype] = (main || "text/plain").toLowerCase().split("/");
  return { type: type || "text", subtype: subtype || "plain", params: params(rest) };
}

function splitParams(value: string): string[] {
  const out: string[] = []; let cur = "", quoted = false;
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    if (c === '"') quoted = !quoted;
    if (c === "\\" && quoted) { cur += c + (value[i + 1] ?? ""); i++; continue; }
    if (c === ";" && !quoted) { out.push(cur.trim()); cur = ""; continue; }
    cur += c;
  }
  out.push(cur.trim());
  return out;
}

function params(list: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const p of list) {
    const eq = p.indexOf("=");
    if (eq <= 0) continue;
    let v = p.slice(eq + 1).trim();
    if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) v = v.slice(1, -1).replace(/\\(.)/g, "$1");
    out[p.slice(0, eq).trim().toLowerCase()] = v;
  }
  return out;
}

export function parseMime(buf: Buffer, start = 0, end = buf.length, depth = 0, defaultType = "text/plain"): Part {
  const { headerStop, bodyStart } = headerEnd(buf, start, end);
  const headers = parseHeaders(buf.toString("latin1", start, headerStop));
  const ct = headers.find((h) => h.name === "content-type")?.value ?? defaultType;
  const { type, subtype, params } = parseContentType(ct);
  const part: Part = { start, bodyStart, end, headers, type, subtype, params, children: [] };
  if (depth >= MAX_DEPTH) return part;
  if (type === "multipart" && params.boundary) {
    const delimiter = Buffer.from("--" + params.boundary, "latin1");
    const childType = subtype === "digest" ? "message/rfc822" : "text/plain";
    // Zoek grenzen alleen aan het begin van een regel.
    const marks: { at: number; after: number; last: boolean }[] = [];
    let i = bodyStart;
    while (i < end) {
      const at = buf.indexOf(delimiter, i);
      if (at < 0 || at >= end) break;
      if (at === bodyStart || buf[at - 1] === 10) {
        const last = buf[at + delimiter.length] === 45 && buf[at + delimiter.length + 1] === 45;
        let after = buf.indexOf(10, at + delimiter.length);
        after = after < 0 || after >= end ? end : after + 1;
        marks.push({ at, after, last });
        if (last) break;
      }
      i = at + delimiter.length;
    }
    for (let k = 0; k + 1 < marks.length || (k < marks.length && !marks[k].last); k++) {
      if (marks[k].last) break;
      const from = marks[k].after;
      // De regelovergang vóór de volgende grens hoort bij die grens.
      let to = k + 1 < marks.length ? marks[k + 1].at : end;
      if (to > from && buf[to - 1] === 10) to--;
      if (to > from && buf[to - 1] === 13) to--;
      if (to < from) to = from;
      part.children.push(parseMime(buf, from, to, depth + 1, childType));
    }
  } else if (type === "message" && (subtype === "rfc822" || subtype === "global")) {
    part.message = parseMime(buf, bodyStart, end, depth + 1);
  }
  return part;
}

/** Zoekt deel "1.2.3". Een bericht zonder delen heeft alleen deel 1 (de inhoud zelf). */
export function findPart(root: Part, path: number[]): Part | null {
  let cur: Part = root;
  for (const [i, n] of path.entries()) {
    if (i > 0 && cur.message && !cur.children.length) cur = cur.message;
    if (cur.children.length) { const next = cur.children[n - 1]; if (!next) return null; cur = next; }
    else if (n !== 1) return null;
  }
  return cur;
}

export function lineCount(buf: Buffer, from: number, to: number) {
  let n = 0;
  for (let i = from; i < to; i++) if (buf[i] === 10) n++;
  if (to > from && buf[to - 1] !== 10) n++;
  return n;
}
