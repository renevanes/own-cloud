/** Het scherm Ondertekening van de eigenaar (/api/ondertekening). Wat hij doet staat in kern.ts. */
import type { FastifyInstance } from "fastify";
import { requireOwner, uid } from "../auth.js";
import { object, string } from "../apiContract.js";
import { beleidVan, zetBeleid } from "../beleid/index.js";
import { db } from "../db.js";
import { bedrijfVan } from "../facturen/index.js";
import { lees as huisstijl } from "../huisstijl/stand.js";
import { schrijf } from "../rollen/logboek.js";
import { OWNER_ID } from "../users.js";
import { bedrijfsblok, eigenVan, LEEG, ondertekeningDicht, REGEL, voorbeeld, zetBlok } from "./kern.js";
import type { Bedrijfsblok } from "./opmaak.js";

/** Wie hem gebruikt, in gewone woorden: ieder kiest zelf, staat klaar, of onder alle mail. */
type Wie = "zelf" | "voor" | "vast";
/** Wat we al weten uit Huisstijl en Facturen, zodat er zo min mogelijk in te vullen is. */
function voorstel(): Bedrijfsblok {
  const b = bedrijfVan(OWNER_ID), plaats = [b.postcode, b.plaats].filter(Boolean).join(" ");
  return { ...LEEG, naam: huisstijl().naam ?? b.naam, adres: [b.straat, plaats].filter(Boolean).join(", "), telefoon: b.telefoon, site: b.site.replace(/^https?:\/\//i, ""), voet: [b.kvk && `KvK ${b.kvk}`, b.btw && `Btw ${b.btw}`].filter(Boolean).join(" · ") };
}
const VELDEN = { naam: string(80), adres: string(160), telefoon: string(40), site: string(160), regel: string(200), voet: string(600), logo: { type: "string", enum: ["links", "boven", "geen"] } };
const schoon = (b: Bedrijfsblok): Bedrijfsblok => Object.fromEntries(Object.entries(b).map(([k, v]) => [k, k === "voet" ? v.replace(/\r\n/g, "\n").trim() : v.replace(/\s+/g, " ").trim()])) as unknown as Bedrijfsblok;

export function ondertekeningRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireOwner);
  const stand = async (me: number) => {
    const b = bedrijfsblok(), gegevens = b ?? voorstel(), regel = beleidVan("cloud")[REGEL], dienst = beleidVan("dienst")[REGEL]?.stand === "verplicht";
    const wie: Wie = !regel?.waarde ? "zelf" : regel.stand === "verplicht" ? "vast" : "voor";
    return { gemaakt: !!b, gegevens, wie: b ? wie : "voor", dienst, logo: !!huisstijl().logo, reden: ondertekeningDicht(), html: await voorbeeld(gegevens, eigenVan(me)) };
  };
  app.get("/api/ondertekening", async (req) => stand(uid(req)));
  app.post<{ Body: Bedrijfsblok }>("/api/ondertekening/voorbeeld", { schema: { body: object(VELDEN, Object.keys(VELDEN)) } }, async (req) => ({ html: await voorbeeld(schoon(req.body), eigenVan(uid(req))) }));
  app.put<{ Body: Bedrijfsblok & { wie: Wie } }>("/api/ondertekening", {
    schema: { body: object({ ...VELDEN, wie: { type: "string", enum: ["zelf", "voor", "vast"] } }, [...Object.keys(VELDEN), "wie"]) },
  }, async (req, reply) => {
    const dicht = ondertekeningDicht(), { wie, ...rest } = req.body, b = schoon(rest);
    if (dicht) return reply.code(409).send({ error: dicht });
    if (!b.naam) return reply.code(400).send({ error: "Vul de naam van je bedrijf in" });
    const was = beleidVan("cloud")[REGEL], nieuw = wie === "zelf" ? null : { stand: wie === "vast" ? "verplicht" as const : "voor" as const, waarde: true };
    db.transaction(() => { zetBlok(b); zetBeleid("cloud", { [REGEL]: nieuw }); })();
    if (JSON.stringify(was ?? null) !== JSON.stringify(nieuw)) schrijf(uid(req), { soort: "regel", detail: REGEL });
    return stand(uid(req));
  });
  /** Weg: iedereen heeft weer zijn eigen handtekening. Wat mensen zelf invulden blijft bewaard. */
  app.delete("/api/ondertekening", async (req) => {
    db.transaction(() => { zetBlok(null); zetBeleid("cloud", { [REGEL]: null }); })();
    schrijf(uid(req), { soort: "regel", detail: REGEL });
    return stand(uid(req));
  });
}
