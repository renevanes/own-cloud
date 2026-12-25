import crypto from "node:crypto";
import { haalOp, veiligAdres } from "../veiligophalen.js";
import { fout, registreerKoppeling } from "./index.js";

registreerKoppeling({
  id: "vaste-link", soort: "videobellen", naam: "Je eigen vaste link", uitleg: "Je persoonlijke vergaderlink van Zoom, Teams, Meet of een andere dienst. Elke afspraak krijgt dezelfde link.",
  velden: [{ id: "adres", naam: "Je vergaderlink", adres: true, voorbeeld: "https://zoom.us/j/1234567890" }],
  vergaderlink: (v) => v.adres,
});

/** De naam van een kamer is het enige slot op een Jitsi-server, dus die is niet te raden. */
const kamer = () => Array.from(crypto.randomBytes(20), (b) => "abcdefghijkmnpqrstuvwxyz23456789"[b % 32]).join("").replace(/(.{5})(?=.)/g, "$1-");

registreerKoppeling({
  id: "jitsi", soort: "videobellen", naam: "Een Jitsi-server", uitleg: "Elke afspraak krijgt een eigen kamer, op een server van jezelf of van een aanbieder die je vertrouwt.", site: "https://jitsi.org",
  velden: [{ id: "server", naam: "Adres van de server", adres: true, voorbeeld: "https://meet.jouwdomein.nl" }],
  async test(k) {
    const r = await haalOp(k.velden.server, { accept: "text/html" });
    if (r.status !== 200 || !/jitsi/i.test(r.tekst)) throw fout("Op dit adres staat geen Jitsi-server");
    return veiligAdres(k.velden.server).hostname;
  },
  vergaderlink: (v) => `${v.server.replace(/\/+$/, "")}/${kamer()}`,
});
