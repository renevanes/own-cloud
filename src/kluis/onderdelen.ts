/** De delen van de kluis die de eigenaar aan of uit kan zetten (web/kluis/delen.js). Uitzetten verbergt; er gaat niets weg. */
import { registreerOnderdeel } from "../gebruik/index.js";

registreerOnderdeel({ id: "stamgegevens", naam: "Stamgegevens", uitleg: "Jij, je mensen, adressen en identiteitsbewijzen, versleuteld in je kluis. Met een seintje als een document bijna verloopt.", voor: ["alleen", "gezin", "zelfstandige", "bedrijf"] });
registreerOnderdeel({ id: "formulieren", naam: "Formulieren invullen", uitleg: "Een pdf met invulvelden vullen met je stamgegevens, ondertekenen, en de reistoestemming voor een kind.", voor: ["alleen", "gezin", "zelfstandige", "bedrijf"] });
