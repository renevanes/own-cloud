// taal: niet vertalen (een voorbeeld dat nergens te kiezen is)
/**
 * Voorbeeld voor wie zelf een koppeling bouwt (BOUWEN.md, "A connection in the cloud itself"). Kopieer dit bestand en
 * test/koppeling-voorbeeld.test.ts, pas ze aan en zet één regel in diensten.ts. Dit voorbeeld staat daar niet in en is dus nergens te kiezen.
 */
import { veiligAdres } from "../veiligophalen.js";
import { fout, registreerKoppeling } from "./index.js";

/** Zo kan de test hier een nagebootste dienst neerzetten. In een test gaat nooit iets naar de echte. */
export const VOORBEELD = { basis: "https://api.voorbeeldpay.example/v1" };

registreerKoppeling({
  id: "voorbeeldpay", soort: "betalen", naam: "Voorbeeldpay", uitleg: "Je klant betaalt met een link.", site: "https://voorbeeldpay.example/sleutels",
  // Wat iemand invult. `geheim` wordt versleuteld bewaard en gaat nooit terug naar het scherm.
  velden: [{ id: "sleutel", naam: "API-sleutel", geheim: true }],
  // Alleen hier mag `haal` naartoe, en dit gaat er elke keer mee.
  hosts: () => [new URL(VOORBEELD.basis).hostname], kop: (v) => ({ Authorization: `Bearer ${v.sleutel}` }),
  // Draait voordat er iets bewaard wordt. Gooi een fout in gewone taal; wat je teruggeeft wordt de naam in de lijst.
  async test(k) {
    const r = await k.haal(`${VOORBEELD.basis}/account`); if (!r.ok) throw fout("Voorbeeldpay neemt deze sleutel niet aan");
    return `Voorbeeldpay, ${r.json<{ name: string }>().name}`;
  },
  // Dit hoort bij de soort `betalen`. Bij `videobellen` is het `vergaderlink`; voor `boekhouden` zie src/boekhouden/moneybird.ts.
  betalen: {
    async maak(k, b) {
      const r = await k.haal(`${VOORBEELD.basis}/links`, { json: { cents: b.bedrag, text: b.tekst }, kop: { "Idempotency-Key": b.eens } });
      if (!r.ok) throw fout("Voorbeeldpay maakte geen link", 502);
      const l = r.json<{ id: string; url: string }>(); return { extern: l.id, adres: veiligAdres(l.url).href };
    },
    async stand(k, extern) { const l = (await k.haal(`${VOORBEELD.basis}/links/${encodeURIComponent(extern)}`)).json<{ paid_on: string | null; cents: number }>(); return l.paid_on ? { dag: l.paid_on, bedrag: l.cents } : null; },
  },
});
