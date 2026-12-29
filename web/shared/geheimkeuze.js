/**
 * Wat je kiest bij een geheim met een link (geheimlink.js): hoe lang, hoe vaak, met een wachtwoord. Voor het scherm in de app (web/uitbreidingen/geheimlink.js) en
 * voor de Kluis (web/kluis/versturen.js). `stand` is het antwoord van /api/kluis/geheimlinks.
 */
const DUUR = [[1, "1 uur"], [24, "1 dag"], [72, "3 dagen"], [168, "7 dagen"], [336, "14 dagen"], [720, "30 dagen"], [2160, "90 dagen"]], KEER = [[1, "1 keer"], [3, "3 keer"], [10, "10 keer"], ["", "Zo vaak als nodig"]];
const duur = (u) => DUUR.find(([n]) => n === u)?.[1] ?? (u === 24 ? "1 dag" : u % 24 ? `${u} uur` : `${u / 24} dagen`);
/** Hoe een nieuwe link begint: je eigen keuzes, binnen wat er in deze cloud mag. */
export const begin = (stand) => ({ uren: Math.min(stand.keuzes.uren ?? stand.dagen * 24, stand.hooguit * 24), keer: stand.keuzes.keer, verberg: stand.keuzes.verberg, toon: stand.keuzes.toon, wachtwoord: "", naam: "" });
export const kort = (k, moetSlot = false) => [`Werkt ${duur(k.uren)}`, k.keer === null ? "zo vaak te openen als nodig" : k.keer === 1 ? "1 keer te openen" : `${k.keer} keer te openen`, k.wachtwoord ? "met een wachtwoord" : moetSlot ? "kies nog een wachtwoord" : "zonder wachtwoord"].join(", ");
const lijst = (naam, label, opties, nu) => `<label>${label}<select name="${naam}">${opties.map(([w, t]) => `<option value="${w}" ${String(w) === String(nu ?? "") ? "selected" : ""}>${t}</option>`).join("")}</select></label>`;
const vink = (naam, label, aan) => `<label class="check"><input type="checkbox" name="${naam}" ${aan ? "checked" : ""}> ${label}</label>`;
/** De velden voor in een formulier. `eigen` = hoe een nieuwe link begint, dus zonder wachtwoord en naam. `moetSlot`: zonder wachtwoord mag het niet. */
export function velden(stand, k, { tekst = true, eigen = false, naam = !eigen, moetSlot = false, esc } = {}) {
  const uren = DUUR.filter(([n]) => n <= stand.hooguit * 24); if (!uren.some(([n]) => n === k.uren)) uren.push([k.uren, duur(k.uren)]); uren.sort((a, b) => a[0] - b[0]);
  const keer = KEER.some(([n]) => (n || null) === k.keer) ? KEER : [[k.keer, `${k.keer} keer`], ...KEER];
  return `${lijst("uren", "Hoe lang werkt de link?", uren, k.uren)}${lijst("keer", "Hoe vaak kan het open?", keer, k.keer)}
    ${eigen ? "" : `<label>${moetSlot ? "Wachtwoord, want dit bestand is vertrouwelijk" : "Wachtwoord (mag leeg blijven)"}<input name="wachtwoord" ${moetSlot ? "required" : ""} maxlength="200" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(k.wachtwoord)}"></label><small class="muted">Geef het wachtwoord apart door, bijvoorbeeld aan de telefoon.</small>`}
    ${naam ? `<label>Naam in je eigen lijst (mag leeg blijven)<input name="naam" maxlength="200" autocomplete="off" placeholder="Bijvoorbeeld Wifi voor de buren" value="${esc(k.naam)}"></label>` : ""}
    ${tekst ? vink("verberg", "Tekst eerst verbergen, tot de ander tikt", k.verberg) : ""}${vink("toon", "Laat mijn naam zien aan de ander", k.toon)}`;
}
/** Wat er in de velden staat; wat er niet bij stond blijft zoals het was. */
export const uitVelden = (f, k) => ({ ...k, uren: Number(f.uren.value), keer: f.keer.value ? Number(f.keer.value) : null, wachtwoord: f.wachtwoord?.value.trim() ?? k.wachtwoord, naam: f.naam?.value.trim() ?? k.naam, verberg: f.verberg?.checked ?? k.verberg, toon: f.toon.checked });
