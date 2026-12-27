/**
 * Veilig openen. Het nakijken van een link gebeurt in de app zelf (web/uitbreidingen/veilig-openen/controle.js). Hier staat alleen
 * wat een server beter kan: uitzoeken waar een link echt heen gaat, zonder dat jouw toestel de site bezoekt.
 */
import type { FastifyInstance } from "fastify";
import { object, string } from "../apiContract.js";
import { registreerOnderdeel } from "../gebruik/index.js";
import { haalOp } from "../veiligophalen.js";
import { beschermd } from "./bak.js";
import { leesHtml } from "./signalen/pagina.js";

const DEEL = "veilig-openen", MAX = 10;
registreerOnderdeel({ id: DEEL, naam: "Veilig openen", uitleg: "Plak een link uit een bericht en zie of hij te vertrouwen lijkt, voordat je hem opent.", voor: [], label: "prive", pakket: "persoonlijk", icoon: "beveiligd", scherm: true,
  kan: ["Zien of een adres op een bekend merk lijkt", "Zien waar een korte link echt heen gaat"],
  gegevens: "Het nakijken gebeurt op je eigen toestel. Alleen om te zien waar een link heen gaat, vraagt je cloud hem op.",
});

/** Stuurt de pagina zelf door? Meta refresh altijd; een script alleen op een korte pagina die verder niets doet. */
export function stuurtDoor(html: string): string | null {
  for (const [tag] of html.slice(0, 100_000).matchAll(/<meta\b[^>]{0,2000}>/gi)) {
    if (!/http-equiv\s*=\s*["']?\s*refresh/i.test(tag)) continue;
    const m = /url\s*=\s*['"]?([^'"\s>]{1,2000})/i.exec(tag); if (m) return m[1].replaceAll("&amp;", "&");
  }
  if (html.length > 6000) return null;
  const m = /location(?:\.href)?\s*=\s*["']((?:https?:|\/)[^"'\s]{1,2000})["']|location\.(?:replace|assign)\(\s*["']((?:https?:|\/)[^"'\s]{1,2000})["']/i.exec(html);
  return m ? (m[1] ?? m[2]).replaceAll("\\/", "/") : null;
}

export async function volg(start: string): Promise<{ stappen: string[]; titel: string; gestopt: string }> {
  const stappen = [start]; let u = start, titel = "";
  try {
    for (;;) {
      const r = await haalOp(u, { accept: "text/html, */*;q=0.1", max: 100_000, kap: true, tijd: 15_000, doorverwijzen: MAX, stap: (n) => { stappen.push(n.href); u = n.href; } });
      if (!/html/i.test(r.type)) break;
      titel = leesHtml(r.tekst, u).titel;
      const door = stuurtDoor(r.tekst); if (!door) break;
      const n = new URL(door, u).href; if (stappen.includes(n)) break;
      if (stappen.length > MAX) return { stappen, titel, gestopt: "Dit adres stuurt steeds door naar een ander adres" };
      stappen.push(n); u = n;
    }
    return { stappen, titel, gestopt: "" };
  } catch (e) { return { stappen, titel, gestopt: (e as { statusCode?: number }).statusCode ? (e as Error).message : "Dit adres is nu niet te bereiken" }; }
}

export function veiligOpenenRoutes(app: FastifyInstance) {
  beschermd(app, DEEL);
  app.post<{ Body: { adres: string } }>("/api/veilig-openen/volg", { schema: { body: object({ adres: { ...string(8000), minLength: 4 } }, ["adres"]) } }, async (req) => volg(req.body.adres));
}
