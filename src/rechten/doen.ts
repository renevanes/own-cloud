/** Wat iemand kan doen en waar geen ander onderdeel over gaat. Zo is het ook bij Regels en per groep in te stellen (src/beleid). */
import { geldt } from "../beleid/index.js";
import { registreerInstelling } from "../beleid/lijst.js";

const vast = { soort: "aan", standaard: true, alleenBeheer: true, recht: true, strengst: (a: boolean, b: boolean) => a && b } as const;
registreerInstelling({ id: "koppelen", naam: "Andere diensten koppelen", icoon: "stekker", vak: "toegang", ...vast,
  uitleg: "Sleutels voor programma's, koppelingen met diensten zoals Google en Microsoft, apps van anderen en seintjes. Staat dit uit, dan werken ook de koppelingen die er al zijn niet meer." });
registreerInstelling({ id: "eigen-programmas", naam: "Eigen programma's gebruiken", icoon: "computer", vak: "toegang", ...vast,
  uitleg: "Mail, agenda en bestanden in een ander programma, zoals Outlook, de agenda van je telefoon of een map op je computer. Staat dit uit, dan kan het alleen in Eigen Cloud zelf." });
registreerInstelling({ id: "mail-buiten", naam: "Mailen met mensen buiten je cloud", icoon: "verzonden", vak: "mail", ...vast,
  uitleg: "Staat dit uit, dan kan iemand alleen mail sturen aan mensen in je cloud. Mail van buiten komt gewoon binnen." });

const fout = (tekst: string) => Object.assign(new Error(tekst), { statusCode: 403 });
export const magKoppelen = (id: number) => geldt("koppelen", id).waarde === true;
export function eisKoppelen(id: number) { if (!magKoppelen(id)) throw fout("Andere diensten koppelen staat voor jou uit. De eigenaar van de cloud kan dat veranderen."); }
export function eisMailBuiten(id: number) { if (geldt("mail-buiten", id).waarde !== true) throw fout("Je kunt alleen mailen met mensen in deze cloud. De eigenaar van de cloud kan dat veranderen."); }
