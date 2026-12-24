/** Onze woordstukjes voor een rij zinnen, om naast de officiële bibliotheek te leggen (workflow Fotozoek-proef). */
import { Woordstukjes } from "../src/photos/inhoud/woordstukjes.js";
const w = new Woordstukjes(process.argv[2]);
const zinnen = ["strand", "een hond op het strand", "Verjaardag van oma", "kinderen in de sneeuw", "rode auto", "zonsondergang boven zee", "café in Zürich", "taart met kaarsjes", "geit", "ijsje", "2 fietsen & een boom!", "a cat on a couch", "vuurwerk 🎆", "'s avonds", "bruiloft, dansen", "œuvre ĳ", "Sinterklaas en zwarte laarzen"];
console.log(JSON.stringify(zinnen.map((zin) => ({ zin, ids: w.splits(zin) }))));
