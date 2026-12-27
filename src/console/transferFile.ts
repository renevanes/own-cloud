/** Eén bestand van de ene opslag naar de andere, met controle van de inhoud. De app heeft een eigen versie (telefoon/bestand.ts): die gaat via de schijf van de telefoon. */
import crypto from "node:crypto";
import type { ObjectStore } from "../cluster/stores.js";

async function hash(store: ObjectStore, key: string) {
  const stream = await store.get(key); if (!stream) return null;
  const digest = crypto.createHash("sha256"); for await (const chunk of stream) digest.update(chunk);
  return digest.digest("hex");
}

/** `kanAlDaar`: er staat al een bestand met deze naam en grootte. Geeft true als dat hetzelfde is en er dus niets hoefde. */
export async function zetOver(source: ObjectStore, target: ObjectStore, { key, size }: { key: string; size: number }, kanAlDaar: boolean) {
  const expected = await hash(source, key);
  if (!expected) throw new Error(`Bronbestand ontbreekt: ${key}`);
  if (kanAlDaar && await hash(target, key) === expected) return true;
  const body = await source.get(key); if (!body) throw new Error(`Bronbestand ontbreekt: ${key}`);
  await target.put(key, body, size);
  const actual = await hash(target, key);
  if (!actual) throw new Error(`1 bestand ontbreekt in ${target.name} na het kopiëren (bijv. ${key})`);
  if (actual !== expected) throw new Error(`Bestand beschadigd in ${target.name} na het kopiëren: ${key}`);
  return false;
}
