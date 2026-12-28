/**
 * Onkosten buiten het eigen scherm: de regel "Indienen als onkosten" in het menu van een bestand of een bijlage. Het scherm zelf staat in
 * web/uitbreidingen/onkosten.js en komt pas binnen als je het opent.
 */
const BON = /\.(pdf|jpe?g|png|webp|heic|heif)$/i;
function createOnkosten({ api, me }) {
  return {
    /** Leeg als het onderdeel uit staat, of als dit geen bon kan zijn. */
    actie: (act, naam) => (me()?.onderdelen?.includes("onkosten") && BON.test(naam ?? "") ? act("onkosten", "bon", "Indienen als onkosten") : ""),
    async zetErin({ bestand, bijlage }) {
      if (bijlage) { const { map } = await api("/api/onkosten/map", { method: "POST", body: {} }); bestand = (await api(`/api/mail/attachments/${bijlage}/bewaar`, { method: "POST", body: { naar: "bestanden", map } })).id; }
      location.hash = `deel/onkosten/${(await api("/api/onkosten", { method: "POST", body: { bestand } })).id}`;
    },
  };
}
/** Hoe dit onderdeel in de app komt: zie index.js. */
export const onderdeel = { maak: createOnkosten };
