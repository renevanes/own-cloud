/**
 * De kluis openen met een fysieke sleutel (zoals een YubiKey) of een passkey. De sleutel rekent met zijn eigen geheim een vast antwoord uit
 * (WebAuthn, uitbreiding PRF); dat antwoord opent de hoofdsleutel (geheim.js) en gaat nooit naar de server. In de app komt deze pagina
 * niet van het adres van de cloud, en daar werkt dit dus niet: daar is er de vingerafdruk.
 */
import { inApp } from "./brug.js";
import { b64, fysiekeVraag, van64 } from "./geheim.js";

export const kanFysiek = () => !inApp && typeof window.PublicKeyCredential === "function" && !!navigator.credentials?.get && window.isSecureContext && !/^[\d.]+$|:/.test(location.hostname);

const TIJD = 120_000, willekeurig = (n) => crypto.getRandomValues(new Uint8Array(n));
function gewoon(err) {
  if (err?.name === "NotAllowedError") return new Error("Geannuleerd of niet gelukt. Probeer het opnieuw.");
  if (err?.name === "InvalidStateError") return new Error("Deze sleutel hoort al bij je kluis.");
  if (err?.name === "SecurityError") return new Error("Dit werkt alleen op het gewone adres van je cloud, met https.");
  if (err?.name === "NotSupportedError") return new Error("Deze sleutel kan je kluis niet openen. Probeer een andere.");
  return err;
}

/** Laat een van de sleutels van deze kluis antwoorden: { nummer, uitkomst }. */
export async function vraagSleutel(kluis, nummers) {
  let c;
  try {
    c = await navigator.credentials.get({ publicKey: {
      challenge: willekeurig(32), rpId: location.hostname, timeout: TIJD, userVerification: "required",
      allowCredentials: nummers.map((n) => ({ type: "public-key", id: van64(n) })), extensions: { prf: { eval: { first: await fysiekeVraag(kluis) } } },
    } });
  } catch (err) { throw gewoon(err); }
  const uit = c.getClientExtensionResults().prf?.results?.first;
  if (!uit) throw new Error("Deze sleutel of browser kan je kluis niet openen. Probeer een andere.");
  return { nummer: b64(new Uint8Array(c.rawId)), uitkomst: new Uint8Array(uit) };
}

/** Een nieuwe sleutel klaarmaken. Een eigen gebruikersnummer: zo vervangt hij nooit de passkey waarmee je inlogt. */
export async function nieuweSleutel(kluis, bestaande) {
  let c;
  try {
    c = await navigator.credentials.create({ publicKey: {
      challenge: willekeurig(32), rp: { id: location.hostname, name: "Eigen Cloud, kluis" }, user: { id: willekeurig(32), name: "Kluis", displayName: "Kluis" },
      pubKeyCredParams: [-7, -8, -257].map((alg) => ({ type: "public-key", alg })), timeout: TIJD, attestation: "none", hints: ["security-key"],
      authenticatorSelection: { residentKey: "discouraged", userVerification: "required" },
      excludeCredentials: bestaande.map((n) => ({ type: "public-key", id: van64(n) })), extensions: { prf: { eval: { first: await fysiekeVraag(kluis) } } },
    } });
  } catch (err) { throw gewoon(err); }
  const prf = c.getClientExtensionResults().prf, nummer = b64(new Uint8Array(c.rawId));
  if (!prf?.enabled && !prf?.results) throw new Error("Deze sleutel of browser kan je kluis niet openen. Probeer een andere.");
  // Veel sleutels antwoorden pas bij een tweede aanraking.
  return prf.results?.first ? { nummer, uitkomst: new Uint8Array(prf.results.first) } : vraagSleutel(kluis, [nummer]);
}
