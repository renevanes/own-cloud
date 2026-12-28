import * as gevonden from "./lijst.js"; // maakt de server uit de bestanden in deze map (src/webschil.ts)

/**
 * Alle onderdelen van de app. Een nieuw onderdeel hoeft hier niet bij: zet in je eigen bestand
 *   export const onderdeel = { maak: (context, delen) => createIets(context), instellingen: (iets, naam) => iets.show(naam) };
 * Het heet dan zoals het bestand (features.iets in web/schermen). `delen` geeft de andere onderdelen, gemaakt zodra iemand ze
 * nodig heeft; de volgorde maakt dus niet uit. `instellingen` is alleen nodig met een eigen scherm bij Instellingen.
 */
export function createFeatures(context) {
  function section(id, label) {
    const root = document.createElement("section"); root.className = "settings-sec"; root.dataset.sec = id; root.hidden = true; document.querySelector("#tab-instellingen").append(root);
    const link = document.createElement("a"); link.href = `#instellingen/${id}`; link.dataset.sec = id; link.textContent = label; document.querySelector("#settingsNav").append(link); return root;
  }
  const namen = Object.keys(gevonden), klaar = new Map(), bezig = new Set(), delen = {};
  const geef = (naam) => {
    if (klaar.has(naam)) return klaar.get(naam);
    if (bezig.has(naam)) throw new Error(`Onderdelen hebben elkaar over en weer nodig: ${[...bezig, naam].join(", ")}`);
    bezig.add(naam);
    const deel = gevonden[naam].maak({ ...context, section, houdBij: (...a) => delen.verversen.houdBij(...a) }, delen);
    bezig.delete(naam); klaar.set(naam, deel); return deel;
  };
  for (const naam of namen) Object.defineProperty(delen, naam, { enumerable: true, get: () => geef(naam) });
  namen.forEach(geef);
  return Object.assign(Object.create(delen), {
    boot: () => { delen.meldingen.aantal(); void delen.chat.begin(); delen.uitbreidingen.bewaar(); delen.telefoonbestand.kijk(); return delen.offline.start().catch(() => {}); }, clearOffline: delen.offline.clear,
    settings: (naam) => { for (const n of namen) gevonden[n].instellingen?.(delen[n], naam); },
  });
}
