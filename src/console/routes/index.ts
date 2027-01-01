import { aanbiederRoutes } from "./aanbieder.js";
import type { Kluis, Routes } from "./basis.js";
import { bladRoutes } from "./blad.js";
import { dienstRoutes } from "./dienst.js";
import { domeinRoutes } from "./domein.js";
import { koppelRoutes } from "./koppelen.js";
import { nieuwRoutes } from "./nieuw.js";
import { overstapRoutes } from "./overstap.js";
import { overzichtRoutes } from "./overzicht.js";
import { sleutelRoutes } from "./sleutel.js";
import { startRoutes } from "./starten.js";
import { sterkRoutes } from "./sterk.js";
import { techniekKluisConsoleRoutes } from "./techniekkluis.js";

/** Een beperkte kluis mag de volle routes niet: die horen bij de eigenaar. `/api/config` blijft, zonder geheimen. */
function alleenVol(s: Routes, k: Kluis): Routes {
  const dicht = (reply: { code(n: number): { send(body: unknown): unknown } }) => reply.code(403).send({ error: "Deze kluis kan minder. De volle kluis blijft van de eigenaar." });
  const op = (method: keyof Routes) => ((pad: string, doe: Parameters<Routes["get"]>[1]) => s[method](pad, async (req, reply) => {
    if (k.cfg().console.techniek && pad !== "/api/config") return dicht(reply);
    return doe(req, reply);
  })) as Routes["get"];
  return { get: op("get"), post: op("post"), put: op("put"), delete: op("delete") };
}

/** Alles achter het slot dat op de computer en in de app hetzelfde is; wat zonder open kluis werkt staat in voordeur.ts. */
export function gedeeld(s: Routes, k: Kluis) {
  techniekKluisConsoleRoutes(s, k);
  for (const f of [overzichtRoutes, sleutelRoutes, bladRoutes, koppelRoutes, sterkRoutes, domeinRoutes, dienstRoutes, aanbiederRoutes, startRoutes, nieuwRoutes, overstapRoutes]) f(alleenVol(s, k), k);
}
