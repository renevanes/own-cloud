// taal: niet vertalen (geen tekst voor mensen, alleen een regel in een opstartscript)
import crypto from "node:crypto";

/** Een sleutel voor de versleutelde map op een dataserver (schijfslot in cloudinit.ts). */
export const slotSleutel = () => crypto.randomBytes(32).toString("hex");

/**
 * Hetzner en OVHcloud kennen geen eigen plek voor een sleutel bij de server. Wel geven ze het opstartscript aan de server terug, ook na een
 * herstart. Daarom staat hij daar als laatste regel in. Alleen in een script dat er een slot mee maakt; een getuige heeft er geen.
 */
export const metSleutel = (script: string) => (script.includes("eigen-slot maak") ? script + "\n# eigen-slot " + slotSleutel() + "\n" : script);
