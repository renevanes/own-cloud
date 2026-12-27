import crypto from "node:crypto";
/** Een korte vingerafdruk van de inhoud, voor een dienst die zelf niet zegt welke versie iets heeft. */
export const versieVan = (o: unknown) => crypto.createHash("sha256").update(JSON.stringify(o)).digest("base64url").slice(0, 22);
