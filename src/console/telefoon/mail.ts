/** In plaats van nodemailer: de app probeert de mailserver zelf (SmtpCheck.java), altijd over een beveiligde verbinding. */
import { mail } from "./brug.js";

interface Bericht { from?: string; to: string; subject: string; text: string }
export const createTransport = (url: string) => ({ verify: () => mail({ url }), sendMail: (bericht: Bericht) => mail({ url, bericht }) });
export default { createTransport };
