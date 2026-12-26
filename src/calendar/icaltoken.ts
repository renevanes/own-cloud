import crypto from "node:crypto";
import { config } from "../config.js";

/** Het geheime stuk in het adres waarmee andere agenda's meelezen. */
export function icalTokenFor(userId: number): string | null {
  if (!config.icalToken) return null;
  if (userId === 1) return config.icalToken;
  return crypto.createHmac("sha256", config.sessionSecret).update(`ical-user:${userId}:${config.icalToken}`).digest("hex").slice(0, 32);
}
