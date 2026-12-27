/** Hoe we bladeren in een map die in een andere cloud staat: over WebDAV, net als bij Nextcloud (src/gdrive/webdav.ts). */
import { registreerLezer } from "../gdrive/lezer.js";
import { davLezer, davSchrijver } from "../gdrive/webdav.js";
import { DIENST } from "./daar.js";
import { deling } from "./delingen.js";
import { magNextcloud, MAPPEN_FEATURE, mag } from "./regel.js";
import { buur } from "./schaduw.js";

registreerLezer(DIENST, { ...davLezer, naam: "Andere cloud", merk: "andere cloud", soort: "delen.clouds", scherm: "verbonden", functie: MAPPEN_FEATURE, export: false, vanMens: true, mag: (me, bron) => (buur(deling(bron)?.mens_id ?? "") ? magNextcloud(me) : mag(me)),
  schrijf: { ...davSchrijver, mag: (id) => deling(id)?.rol === "write" } });
