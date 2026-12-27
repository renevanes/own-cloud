import { aanbiederRoutes } from "./aanbieder.js";
import type { Kluis, Routes } from "./basis.js";
import { dienstRoutes } from "./dienst.js";
import { domeinRoutes } from "./domein.js";
import { koppelRoutes } from "./koppelen.js";
import { overzichtRoutes } from "./overzicht.js";
import { sleutelRoutes } from "./sleutel.js";

/** Alles wat op de computer en in de app hetzelfde is. Wat hier niet staat, heeft nog een eigen versie in server.ts en in android/core. */
export function gedeeld(s: Routes, k: Kluis) {
  for (const f of [overzichtRoutes, sleutelRoutes, koppelRoutes, domeinRoutes, dienstRoutes, aanbiederRoutes]) f(s, k);
}
