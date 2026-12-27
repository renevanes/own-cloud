import assert from "node:assert/strict";
import { test } from "node:test";
import { maakRest } from "../web/kluis/rest.js";

test("kluis: wat van een verdwenen onderdeel is, valt op; de rest niet", () => {
  const lijst = [
    { id: "a", soort: "bestand" }, { id: "b", soort: "notitie" }, { id: "c", soort: "map" }, { id: "d", soort: "kapot" }, { id: "e", soort: "stam" }, { id: "f", soort: "bestand", bij: "e" },
    { id: "g", soort: "verdwenen" }, { id: "h", soort: "bestand", bij: "g" }, { id: "i", soort: "bestand", bij: "ook-weg" }, { id: "j" },
  ];
  const items = new Map(lijst.map((i) => [i.id, i])), rest = maakRest({ items: () => lijst }, () => items, (s: string) => s === "stam");
  assert.deepEqual(lijst.filter(rest.is).map((i) => i.id), ["g", "h", "i"]);
});
