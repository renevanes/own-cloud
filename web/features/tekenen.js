/**
 * Ondertekenen buiten zijn eigen scherm: de regel in het menu van een pdf in Bestanden, en Contracten in het dossier van een klant (werk.js). Het scherm zelf
 * staat in web/uitbreidingen/tekenen.js en komt pas binnen als je het opent.
 */
function createTekenen({ me }, delen) {
  const aan = () => !!me()?.onderdelen?.includes("tekenen"), deel = () => delen.uitbreidingen.laad("tekenen");
  return {
    aan,
    /** Leeg als het onderdeel uit staat, of als het geen pdf is. */
    actie: (act, f) => (aan() && f.soort === "application/pdf" ? act("tekenen", "vink", "Laten ondertekenen") : ""),
    met: async (bestand) => (await deel()).met(bestand),
    vanKlant: async (klant) => (await deel()).vanKlant(klant),
    nieuw: async (klant) => (await deel()).nieuw(klant),
  };
}

/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createTekenen };
