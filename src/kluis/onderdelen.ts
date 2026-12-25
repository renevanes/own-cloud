/** De delen van de kluis die de eigenaar aan of uit kan zetten (web/kluis/delen.js). Uitzetten verbergt; er gaat niets weg. */
import { registreerOnderdeel } from "../gebruik/index.js";

/** Hun scherm staat in de kluis; web/uitbreidingen/<id>.js stuurt daarheen. */
const vast = { voor: ["alleen", "gezin", "zelfstandige", "bedrijf"], label: "proef", pakket: "documenten", scherm: true } as const;
registreerOnderdeel({ id: "stamgegevens", naam: "Stamgegevens", icoon: "contacten", uitleg: "Jij, je mensen, adressen en identiteitsbewijzen, versleuteld in je kluis. Met een seintje als een document bijna verloopt.", ...vast });
registreerOnderdeel({ id: "formulieren", naam: "Formulieren invullen", icoon: "tekst", uitleg: "Een pdf met invulvelden vullen met je stamgegevens, ondertekenen, en de reistoestemming voor een kind.", ...vast });
registreerOnderdeel({ id: "id-kopie", naam: "Veilige ID-kopie", icoon: "kaartje", uitleg: "Een kopie van je paspoort of ID-kaart zonder BSN en pasfoto, met een watermerk voor wie hij is.", ...vast });
