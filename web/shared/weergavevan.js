/**
 * Welke weergave een scherm nu toont: wat je er net koos, anders waar het volgens Hoe … werkt mee opent (`vast()`, null = wat je het laatst koos), en
 * anders wat je op dit toestel het laatst koos. Per toestel, want op een telefoon kijk je anders dan op een groot scherm. `id` mag een functie zijn, voor
 * een scherm dat het per lijst onthoudt.
 */
export function weergaveVan({ id, weergaven, standaard, vast = () => null }) {
  const sleutel = () => `weergave-${typeof id === "function" ? id() : id}`, kan = (w) => (Object.hasOwn(weergaven, w) ? w : null), net = new Map();
  const laatst = () => { try { return localStorage.getItem(sleutel()); } catch { return null; } };
  return {
    nu: () => kan(net.get(sleutel())) ?? kan(vast()) ?? kan(laatst()) ?? standaard,
    kies(w) { net.set(sleutel(), w); try { localStorage.setItem(sleutel(), w); } catch { /* geen opslag: dan geldt het zolang de app open is */ } },
    /** Na een wijziging bij Hoe … werkt: dan geldt die, ook als je net iets anders koos. */
    opnieuw() { net.clear(); },
  };
}
