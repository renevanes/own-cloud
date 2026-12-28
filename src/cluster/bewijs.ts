/**
 * Wat een server zelf naging over de versies die hij kreeg: een klein bestand naast de updater, dus ook te lezen zonder database.
 * Zo kan elke server in de app laten zien dat hij een echte versie draait (uitgave.ts).
 */
import fs from "node:fs";
import path from "node:path";
import type { Echt } from "./uitgave.js";

/** `door`: waarmee het bewezen is; "toch" als de eigenaar hem zonder kenmerk toeliet, of als het een versie is die hier al draaide. */
export interface Bewijs { versie: string; /** De vingerafdruk van wat er is geïnstalleerd. */ inhoud: string; door: Echt["door"] | "toch"; commit?: string; gemaakt?: number; sleutel?: string; /** Wanneer het is nagekeken (ms). */ at: number }

const bestand = (map: string) => path.join(map, "echtheid.json");
const lees = (map: string): Bewijs[] => { try { const l: unknown = JSON.parse(fs.readFileSync(bestand(map), "utf8")); return Array.isArray(l) ? l as Bewijs[] : []; } catch { return []; } };

export const bewijs = (map: string, versie: string) => lees(map).find((b) => b.versie === versie);

/** Het bewijs staat er al voordat de versie draait. Na terugzetten geldt dat van de vorige dus weer; vandaar een paar. */
export function onthoudBewijs(map: string, versie: string, image: string, echt: Echt | "toch" | null, at = Date.now()) {
  const inhoud = image.split("@")[1] ?? "", oud = lees(map), al = oud.find((b) => b.versie === versie && b.inhoud === inhoud);
  if (!echt || (echt === "toch" && al)) return; // wat al bewezen was, blijft bewezen
  const nieuw: Bewijs = echt === "toch" ? { versie, inhoud, door: "toch", at } : { versie, inhoud, door: echt.door, commit: echt.commit, gemaakt: echt.gemaakt, ...(echt.sleutel ? { sleutel: echt.sleutel } : {}), at };
  try {
    fs.writeFileSync(`${bestand(map)}.tmp`, JSON.stringify([nieuw, ...oud.filter((b) => b.versie !== versie)].slice(0, 8)));
    fs.renameSync(`${bestand(map)}.tmp`, bestand(map));
  } catch { /* schijf vol: dan weten we het alleen niet meer na de herstart */ }
}
