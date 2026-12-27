/** Eén bericht aan de eigenaar als er een nieuwer model is dan het model dat hij gebruikt. Er wordt niets vanzelf vervangen. */
import { getSetting, setSetting } from "../db.js";
import { runtime } from "../cluster/runtime.js";
import { blocked, meld, registreerSoort } from "../meldingen/index.js";
import { OWNER_ID } from "../users.js";
import { gekozen, geheugen, klaar, opvolger } from "./modellen.js";

const GEMELD = "assistent_nieuwer_gemeld";
registreerSoort({ id: "assistent.nieuwer", onderdeel: "cloud", naam: "Nieuwer model voor de assistent", uitleg: "Je kiest zelf of je overstapt.", eigenaar: true, standaard: { belang: "stil" },
  doen: ["Je hoeft niets te doen, je assistent blijft gewoon werken.", "Wil je het nieuwe model? Kies het dan bij Assistent."], knop: "Naar Assistent" });

export function meldNieuwer(totaal = geheugen().totaal) {
  const m = gekozen();
  if (!m || !klaar(m) || !runtime.isLeader() || blocked()) return;
  const n = opvolger(m, totaal);
  if (!n || getSetting(GEMELD) === n.id) return;
  setSetting(GEMELD, n.id);
  meld(OWNER_ID, "assistent.nieuwer", { eigen: true, titel: "Er is een nieuwer model voor je assistent",
    tekst: `${n.versie} volgt ${m.versie} op. Je huidige model blijft werken tot het nieuwe klaarstaat.`, link: "instellingen/assistent", sleutel: `assistent:nieuwer:${n.id}` });
}
