// Eigen Cloud Dienst — beheer voor medewerkers van de aanbieder. Gewoon JavaScript, geen bouwstap. Dit is alleen het begin: elke pagina
// heeft een eigen bestand. Praat met /v1/admin/… met "Authorization: Staff <token>". Zie BROKER.md (Beheer door de aanbieder).
import { toast, token } from "./basis.js";
import { vulIconen } from "./iconen.js";
import { applyBrand, loggedIn, renderLogin, startInloggen } from "./inloggen.js";
import { volgKnoppen } from "./knopiconen.js";
import { start, startNavigatie } from "./navigatie.js";
import { api } from "./sessie.js";

vulIconen();
volgKnoppen();

for (const start of [startInloggen, startNavigatie]) start();

// De hulp op de openbare site, in de taal van deze pagina.
if (document.documentElement.lang !== "nl") document.querySelector("[data-uitleg]").href = `https://renevanes.github.io/own-cloud/${document.documentElement.lang}/hulp.html`;
fetch("/v1/brand").then((r) => r.json()).then(applyBrand).catch(() => {});
// Geopend vanuit de app of console van de eigenaar met een eenmalig inlogbewijs (#/overzicht?ticket=…): meteen
// inloggen, zonder mailcode. Het bewijs gaat daarna uit het adres.
(async () => {
  const m = /[?&]ticket=([0-9a-f]{64})/i.exec(location.hash);
  if (m) {
    history.replaceState(null, "", location.hash.replace(/[?&]ticket=[0-9a-f]{64}/i, "") || "#/overzicht");
    try { return await loggedIn(await api("/v1/admin/auth/ticket", { body: { ticket: m[1] }, login: true })); }
    catch (e) { if (!token) { renderLogin(); toast(e.message, true); return; } }
  }
  start();
})();
