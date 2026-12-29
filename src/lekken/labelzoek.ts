/** Is een bijlage een vertrouwelijk bestand uit Bestanden? We herkennen het aan de inhoud: ook onder een andere naam, en ook als het van een ander is die het met je deelt. */
import crypto from "node:crypto";
import { access } from "../bestanden/delen.js";
import { db } from "../db.js";
import { ernaast } from "../leesdraad.js";
import { isVertrouwelijk } from "./label.js";

/** De namen van de bijlagen die vertrouwelijk zijn. */
export async function metLabel(wie: number, bijlagen: { filename: string; content: Buffer }[]): Promise<string[]> {
  if (!db.prepare("SELECT 1 FROM file_labels LIMIT 1").get()) return [];
  const bij = bijlagen.map((b) => ({ naam: b.filename.slice(0, 200), sha: crypto.createHash("sha256").update(b.content).digest("hex") }));
  const rijen = await ernaast("SELECT id, sha256 FROM files WHERE sha256 IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL AND user_id IN (SELECT user_id FROM file_labels) LIMIT 500").all(JSON.stringify([...new Set(bij.map((b) => b.sha))])) as { id: number; sha256: string }[];
  // Alleen wat je zelf mag zien: anders zou je hier merken dat een ander hetzelfde bestand heeft.
  const dicht = new Set(rijen.filter((r) => access(r.id, wie) && isVertrouwelijk(r.id)).map((r) => r.sha256));
  return bij.filter((b) => dicht.has(b.sha)).map((b) => b.naam);
}
