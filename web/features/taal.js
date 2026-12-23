import { kiesTaal, taal } from "/shared/weergave.js";

/**
 * De taal hoort bij je account: kies je hem op je telefoon, dan volgt je computer. Geeft true als de pagina opnieuw laadt in
 * de taal van dit account. Wie nooit koos, ziet de taal van zijn toestel.
 */
export async function taalVanAccount(keuze) {
  if (!keuze || keuze === taal()) return false;
  try { await kiesTaal(keuze); } catch { return false; }
  window.EigenPhone?.taal?.(keuze); // de schermen en meldingen van de app zelf gaan mee
  if (taal() !== keuze) return false; // geen cookies: dan zou dit eindeloos herhalen
  location.reload(); return true;
}

export const onderdeel = {
  maak: ({ api }) => {
    window.addEventListener("taal", (e) => { window.EigenPhone?.taal?.(e.detail.taal); e.detail.wacht(api("/api/settings/taal", { method: "PUT", body: { taal: e.detail.taal } })); });
    return {};
  },
};
