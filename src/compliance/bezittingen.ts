/**
 * De servers en toestellen die je cloud kent, voor de lijst Apparaten en programma's (ISO 27001, 5.9). Van wie de eigenen toestellen zelf regelt, staat er alleen
 * dat die er zijn: welke dat zijn gaat de eigenaar niet aan (src/toestellen).
 */
import { clusterService } from "../cluster/routes.js";
import { beheert, toestellenVan } from "../toestellen/index.js";
import { listUsers, OWNER_ID } from "../users.js";
import { plekkenVan } from "../zekerheid/routes.js";
import type { Weetje } from "./registers.js";

export interface Bezit { id: string; naam: string; soort: "toestel" | "server"; wie: string; beveiligd: "ja" | "zoek"; bij: "ja" | "zoek"; weetjes: Weetje[] }
const sleutel = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);

/** `opSlot`: zijn de schijven van alle servers versleuteld, voor zover je cloud dat weet? */
export function bezittingenNu(opSlot: boolean, nu = Date.now()): Bezit[] {
  const svc = clusterService(), servers = svc?.db ? plekkenVan(svc, nu).filter((p) => ["hoofd", "reserve", "getuige"].includes(p.soort)) : [], per = new Map<string, Bezit>();
  for (const p of servers) { const naam = `Server bij ${p.naam}${p.stad ? `, ${p.stad}` : ""}`, id = `server-${sleutel(`${p.naam}-${p.stad ?? ""}`)}`; per.set(id, { id, naam, soort: "server", wie: "Wie de cloud beheert", beveiligd: opSlot ? "ja" : "zoek", bij: "ja", weetjes: [{ tekst: "Je cloud houdt deze server zelf bij." }] }); }
  for (const u of listUsers().filter((x) => x.status === "active")) {
    if (!beheert(OWNER_ID, u.id)) { per.set(`van-${u.id}`, { id: `van-${u.id}`, naam: `Toestellen van ${u.name}`, soort: "toestel", wie: u.name, beveiligd: "zoek", bij: "zoek", weetjes: [{ tekst: `${u.name} regelt de eigen toestellen zelf. Vraag of ze op slot gaan en updates krijgen.` }] }); continue; }
    // Twee browsers op dezelfde computer zijn één ding om na te kijken: "Chrome op Windows" en "Firefox op Windows" gaan samen.
    for (const t of toestellenVan(u.id).filter((x) => x.ingelogd)) {
      const op = / op (.+)$/.exec(t.model)?.[1], naam = t.naam !== t.model ? t.naam : t.soort === "browser" && op ? `Computer met ${op}` : t.model, id = ["toestel", u.id, sleutel(naam)].join("-");
      if (!per.has(id)) per.set(id, { id, naam, soort: "toestel", wie: u.name, beveiligd: "zoek", bij: "zoek", weetjes: [] });
    }
  }
  return [...per.values()];
}
