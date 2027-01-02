/**
 * Wie een groep mag maken. Standaard mag elk lid dat, voor mensen die hij zelf kiest. De eigenaar kan het uitzetten.
 * Extra postvakken, een adres geven en de groep weghalen blijven bij de eigenaar.
 */
import { geldt } from "../beleid/index.js";
import { registreerInstelling } from "../beleid/lijst.js";
import { FEATURES } from "../cluster/updates.js";
import { runtime } from "../cluster/runtime.js";
import { OWNER_ID } from "../users.js";
import { gast } from "./index.js";

export const GROEPEN_LID_FEATURE = "groepen-lid-v1";
FEATURES.push(GROEPEN_LID_FEATURE);
registreerInstelling({
  id: "groepen-maken", naam: "Groepen maken", icoon: "personen",
  uitleg: "Een lid maakt een groep voor mensen die hij zelf kiest, en beheert die groep daarna. De eigenaar van de cloud kan het altijd. Over verlof, onkosten en regels van de leden beslist zo'n beheerder pas als de eigenaar dat aanzet. Een adres geven, de groep openzetten voor mail van buiten, de groep weghalen en extra postvakken blijven bij de eigenaar.",
  soort: "aan", vak: "toegang", standaard: true, alleenBeheer: true, recht: true, strengst: (a, b) => a && b,
});

/** Mag deze persoon een groep maken? De eigenaar altijd; een lid tot de eigenaar het uitzet. Een gast nooit. */
export const magGroepMaken = (id: number) => id === OWNER_ID || (!gast(id) && !runtime.featureMissing(GROEPEN_LID_FEATURE) && geldt("groepen-maken", id).waarde === true);
