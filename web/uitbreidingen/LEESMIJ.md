# Uitbreidingen

Hier staat de code van apps die mensen er zelf bij zetten, op Meer (`web/features/meer.js`). Niets in deze map laadt vanzelf; `web/features/uitbreidingen.js`
haalt `<id>.js` op zodra het onderdeel aan staat en nodig is. Aanmelden doet de server met `registreerOnderdeel` (FUNDAMENT.md).

- `<id>.js`: `export const onderdeel = { maak: (kit) => ({ show(sub) {}, leave() {} }), stijl: true }`. `kit.root` is je eigen lege scherm.
- `<id>.css`: alleen met `stijl: true`. Begin elke regel met `[data-deel=<id>]` of een eigen voorvoegsel.
- `<id>/…js`: meer bestanden, door je eigen bestand geladen. Alles van een onderdeel dat aan staat werkt ook zonder verbinding.
