/**
 * Wat een eigen server moet kunnen, per rol. Eén lijst: het scherm laat hem zien (web/features/eigenserver.js) en het
 * installatiescript weigert een machine die eronder zit (eigenserver.ts).
 *
 * Gemeten op 26-12-2026: een server met gegevens gebruikt in rust, met een lege cloud, ongeveer 210 MB geheugen en een scheidsrechter 110 MB.
 * De download is 440 MB, zonder de webserver 400 MB. Foto's verwerken en back-ups vragen op piekmomenten veel meer; daarom is 2 GB het minimum,
 * net als bij de servers die je cloud zelf bij een aanbieder maakt. Intel, AMD en ARM hebben dezelfde eisen; wat er op een Raspberry Pi niet kan,
 * staat in src/processor.ts.
 */
export type EigenRol = "hoofd" | "reserve" | "getuige";
export const ROLLEN: EigenRol[] = ["hoofd", "reserve", "getuige"];
export const soortVan = (rol: EigenRol): "data" | "witness" => (rol === "getuige" ? "witness" : "data");

/** Alleen een back-up: geen server die meebeslist of je gegevens kan openen (src/opslag). */
export const OPSLAG = "opslag" as const;
export const OPSLAG_POORT = 7947;

export interface Maat { cpus: number; ram: number; schijf: number }
export interface Eis { rol: EigenRol | typeof OPSLAG; minstens: Maat; beter: Maat; poorten: number[] }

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

/** `inBackup`: wat een back-up van alles nu inneemt, in bytes. Er komt elke dag een volledige back-up van de database bij; vandaar de ruimte. */
export function opslagEis(inBackup: number): Eis {
  const gb = inBackup / 1e9, rond = (n: number) => Math.ceil(n / 5) * 5;
  return { rol: OPSLAG, minstens: { cpus: 1, ram: 1, schijf: rond(gb * 1.5 + SYSTEEM) }, beter: { cpus: 1, ram: 1, schijf: Math.max(50, rond(gb * 3 + SYSTEEM)) }, poorten: [OPSLAG_POORT] };
}

/** Een eigen server die de eigenaar in de app een naam gaf. Een cloud die met de hand is gestart (`eigen first-node`) heeft die niet. */
export const zelfToegevoegd = (n: { provider: string; region?: string | null }) => n.provider === "manual" && !!n.region;

/**
 * Waar een eigen machine staat, als plek om te vergelijken met een stad bij een aanbieder: wat achter hetzelfde internetadres staat, valt ook
 * samen weg. Leeg als het geen eigen machine met een naam is.
 */
export function eigenPlek(n: { provider: string; region?: string | null; ipv4?: string | null }, alle: { provider: string; region?: string | null; ipv4?: string | null }[]): string {
  if (!zelfToegevoegd(n)) return "";
  return (n.ipv4 && alle.find((x) => zelfToegevoegd(x) && x.ipv4 === n.ipv4)?.region) || n.region!;
}
/** Na hoeveel uur stilte er een betaalde server komt in plaats van een eigen; 0 is nooit. De keuze zelf staat in eigenregels.ts, die jobs.ts niet kan laden. */
export const uitval = { naUren: () => 0 };
/** Hoelang een server stil moet zijn voordat er een nieuwe komt. Voor een server die je zelf hebt toegevoegd kiest de eigenaar dat. */
export function wachtMs(n: { provider: string; region?: string | null }, gewoonMin: number): number {
  if (!zelfToegevoegd(n)) return gewoonMin * 60_000;
  const uren = uitval.naUren();
  return uren > 0 ? Math.max(uren * 60, gewoonMin) * 60_000 : Infinity;
}
