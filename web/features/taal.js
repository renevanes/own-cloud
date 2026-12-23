import { kiesTaal, taal } from "/shared/weergave.js";

/**
 * De taal hoort bij je account: kies je hem op je telefoon, dan volgt je computer. Geeft true als de pagina opnieuw laadt in
 * de taal van dit account. Wie nooit koos, ziet de taal van zijn toestel.
 */
export async function taalVanAccount(keuze) {
  if (!keuze || keuze === taal()) return false;
  try { await kiesTaal(keuze); } catch { return false; }
  if (taal() !== keuze) return false; // geen cookies: dan zou dit eindeloos herhalen
  location.reload(); return true;
}

export const onderdeel = {
  maak: ({ api }) => {
    window.addEventListener("taal", (e) => e.detail.wacht(api("/api/settings/taal", { method: "PUT", body: { taal: e.detail.taal } })));
    return {};
  },
};
