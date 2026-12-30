import { aanbiederRoutes } from "./aanbieder.js";
import type { Kluis, Routes } from "./basis.js";
import { bladRoutes } from "./blad.js";
import { dienstRoutes } from "./dienst.js";
import { domeinRoutes } from "./domein.js";
import { koppelRoutes } from "./koppelen.js";
import { nieuwRoutes } from "./nieuw.js";
import { overstapRoutes } from "./overstap.js";
import { overzichtRoutes } from "./overzicht.js";
import { sleutelRoutes } from "./sleutel.js";
import { startRoutes } from "./starten.js";
import { sterkRoutes } from "./sterk.js";

/** Alles achter het slot dat op de computer en in de app hetzelfde is; wat zonder open kluis werkt staat in voordeur.ts. */
export function gedeeld(s: Routes, k: Kluis) {
  for (const f of [overzichtRoutes, sleutelRoutes, bladRoutes, koppelRoutes, sterkRoutes, domeinRoutes, dienstRoutes, aanbiederRoutes, startRoutes, nieuwRoutes, overstapRoutes]) f(s, k);
}
