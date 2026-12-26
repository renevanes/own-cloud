/**
 * Wat een eigen server moet kunnen, per rol. Eén lijst: het scherm laat hem zien (web/features/eigenserver.js) en het
 * installatiescript weigert een machine die eronder zit (eigenserver.ts).
 *
 * Gemeten op 26-12-2026: een server met gegevens gebruikt in rust, met een lege cloud, ongeveer 210 MB geheugen en een scheidsrechter 110 MB.
 * De download is 440 MB, zonder de webserver 400 MB. Foto's verwerken en back-ups vragen op piekmomenten veel meer; daarom is 2 GB het minimum,
 * net als bij de servers die je cloud zelf bij een aanbieder maakt.
 */
export type EigenRol = "hoofd" | "reserve" | "getuige";
export const ROLLEN: EigenRol[] = ["hoofd", "reserve", "getuige"];
export const soortVan = (rol: EigenRol): "data" | "witness" => (rol === "getuige" ? "witness" : "data");

export interface Maat { cpus: number; ram: number; schijf: number }
export interface Eis { rol: EigenRol; minstens: Maat; beter: Maat; poorten: number[] }

/** Vrije schijfruimte (GB) voor het systeem van je cloud zelf: de versie die draait, de vorige, en het logboek. */
const SYSTEEM = 10;
/** Minder dan dit is op een server met gegevens niet zinvol. */
const VLOER = 25;

/** `gebruikt`: wat alles nu inneemt op een server met je gegevens, in bytes. */
export function eisen(gebruikt: number, clusterPort: number): Eis[] {
  const gb = gebruikt / 1e9, rond = (n: number) => Math.ceil(n / 5) * 5;
  const nodig = Math.max(VLOER, rond(gb * 1.25 + SYSTEEM)), ruim = Math.max(80, rond(gb * 3 + SYSTEEM));
  const data = { minstens: { cpus: 1, ram: 2, schijf: nodig }, beter: { cpus: 2, ram: 4, schijf: ruim }, poorten: [25, 80, 443, 465, 993, clusterPort] };
  return [
    { rol: "hoofd", ...data },
    { rol: "reserve", ...data },
    { rol: "getuige", minstens: { cpus: 1, ram: 1, schijf: SYSTEEM }, beter: { cpus: 1, ram: 1, schijf: 20 }, poorten: [clusterPort] },
  ];
}

/** Een eigen server die de eigenaar in de app een naam gaf. Een cloud die met de hand is gestart (`eigen first-node`) heeft die niet. */
export const zelfToegevoegd = (n: { provider: string; region?: string | null }) => n.provider === "manual" && !!n.region;
