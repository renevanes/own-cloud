/** De delen van de kluis die de eigenaar aan of uit kan zetten (web/kluis/delen.js). Uitzetten verbergt; er gaat niets weg. */
import { registreerOnderdeel } from "../gebruik/index.js";

/** Hun scherm staat in de kluis; web/uitbreidingen/<id>.js stuurt daarheen. */
const vast = { voor: ["alleen", "gezin", "vereniging", "zelfstandige", "bedrijf"], label: "proef", pakket: "documenten", scherm: true, nodig: "kluis" } as const;
registreerOnderdeel({ id: "stamgegevens", naam: "Stamgegevens", icoon: "contacten", uitleg: "Jij, je mensen, adressen en identiteitsbewijzen, versleuteld in je kluis. Met een seintje als een document bijna verloopt.", ...vast,
  kan: ["Een foto van je paspoort of ID-kaart vult de gegevens in", "Ook voor je gezin, met adressen en organisaties"],
  gegevens: "Staat versleuteld in je Kluis. Alleen jij kunt het lezen.",
});
registreerOnderdeel({ id: "formulieren", naam: "Formulieren invullen", icoon: "tekst", uitleg: "Een pdf met invulvelden vullen met je stamgegevens, ondertekenen, en de reistoestemming voor een kind.", ...vast,
  kan: ["Bijna alles wordt ingevuld uit je stamgegevens", "Je eigen handtekening eronder"],
  gegevens: "Staat versleuteld in je Kluis. Alleen jij kunt het lezen.",
});
registreerOnderdeel({ id: "id-kopie", naam: "Veilige ID-kopie", icoon: "kaartje", uitleg: "Een kopie van je paspoort of ID-kaart zonder BSN en pasfoto, met een watermerk voor wie hij is.", ...vast,
  kan: ["Je BSN en pasfoto worden zwart", "Er staat op voor wie de kopie is"],
  gegevens: "De kopie wordt op je eigen toestel gemaakt.",
});
registreerOnderdeel({ id: "wachtwoorden", naam: "Wachtwoordkluis", icoon: "sleutel", uitleg: "Al je wachtwoorden, notities en herstelcodes, versleuteld in je kluis. Met een wachtwoordmaker, mappen en eerdere versies.", ...vast,
  kan: ["Haalt je wachtwoorden over uit je browser, Bitwarden, KeePass en meer", "Maakt sterke wachtwoorden en wijst zwakke en dubbele aan", "Bewaart hoe het was als je iets wijzigt"],
  gegevens: "Staat versleuteld in je Kluis. Alleen jij kunt het lezen.",
});
registreerOnderdeel({ id: "authenticator", naam: "Authenticator", icoon: "klok", uitleg: "De codes die je bij het inloggen moet invullen, op al je apparaten. Ze horen bij de logins in je Wachtwoordkluis.", ...vast,
  kan: ["Leest de QR-code van een website uit een foto of schermafbeelding", "Neemt je codes over uit Google Authenticator, Aegis, 2FAS en meer", "Geeft een code ook weer door aan een ander toestel"],
  gegevens: "Staat versleuteld in je Kluis. De codes worden op je eigen toestel gemaakt.",
});
