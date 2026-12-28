// taal: niet vertalen (security.txt is een vast bestand voor beveiligers, in het Engels)
/**
 * Waar iemand een lek in Eigen Cloud meldt: /.well-known/security.txt (RFC 9116), op elke cloud en op de Dienst. Beveiligers kijken daar als eerste. Het is
 * het adres van de makers en niet dat van de eigenaar van de cloud, want een lek in de software zit in alle clouds. De afspraken staan in SECURITY.md.
 */
import type { FastifyInstance } from "fastify";

const ADRES = "support@esape.nl", AFSPRAKEN = "https://github.com/renevanes/own-cloud/blob/main/SECURITY.md", HALFJAAR = 180 * 864e5;
/** De tekst verloopt altijd over een halfjaar: een cloud die nog antwoordt, wijst nog naar het goede adres. */
export const securityTxt = (nu = Date.now()) => [`Contact: mailto:${ADRES}`, `Expires: ${new Date(nu + HALFJAAR).toISOString().replace(/\.\d+Z$/, "Z")}`, "Preferred-Languages: nl, en", `Policy: ${AFSPRAKEN}`, ""].join("\n");

export function meldadresRoute(app: FastifyInstance) {
  app.get("/.well-known/security.txt", async (_req, reply) => reply.type("text/plain; charset=utf-8").header("Cache-Control", "public, max-age=86400").send(securityTxt()));
}
