/** Wat de eigenaar zelf kiest over eigen servers (eigenserver.ts). Staat bij Regels, en het scherm Eigen servers laat zien wat er nu geldt. */
import { cloudGeldt } from "../beleid/index.js";
import { registreerInstelling } from "../beleid/lijst.js";
import { uitval } from "./eigeneisen.js";

const KEUZES = [[0, "Wachten tot hij terug is"], [4, "Vervangen na 4 uur"], [24, "Vervangen na een dag"], [168, "Vervangen na een week"]] as const;
registreerInstelling({ id: "eigen-server-uitval", naam: "Als een eigen server niet meer reageert", icoon: "server", uitleg: "Je krijgt altijd bericht. Bij vervangen huurt je cloud een server bij een van je aanbieders; die kost geld zolang hij draait. Op je eigen machine wordt niets gewist.",
  soort: "getal", vak: "server", standaard: 0, alleenCloud: true, keuzes: KEUZES });
uitval.naUren = () => cloudGeldt("eigen-server-uitval") as number;
export const uitvalNaam = () => KEUZES.find(([u]) => u === uitval.naUren())![1];
