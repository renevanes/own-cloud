import fs from "node:fs";

/** Kan een mailprogramma hier inloggen? Alleen met een certificaat voor het mailadres; zonder staan de poorten uit. */
export const mailClientsAvailable = () => !!process.env.TLS_CERT_FILE && fs.existsSync(process.env.TLS_CERT_FILE) && process.env.DISABLE_IMAP !== "1";
