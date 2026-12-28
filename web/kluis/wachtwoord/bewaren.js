/** Je logins en inlogcodes buiten de kluis bewaren, voor een ander programma. Zo'n bestand is niet versleuteld; dat staat er duidelijk bij. */
import { alsAdressen } from "./binnen/json.js";
import { codesVan } from "./login.js";
import { logins } from "./gedeeld.js";

/** Een tabel zoals browsers en andere programma's hem lezen. Alles staat tussen aanhalingstekens; aan een wachtwoord verandert niets. */
export function alsCsv(items) {
  const cel = (s) => `"${String(s ?? "").replaceAll('"', '""')}"`, codes = (i) => codesVan(i).map((c) => (c.op ? `(gebruikt) ${c.code}` : c.code)).join("\n");
  const rijen = items.map((i) => [i.naam, (i.sites ?? []).join("\n"), i.gebruiker, i.wachtwoord, [i.notitie, codes(i)].filter(Boolean).join("\n\n"), i.totp, i.map, i.favoriet ? "1" : ""]);
  return [["name", "url", "username", "password", "note", "totp", "folder", "favorite"], ...rijen].map((r) => r.map(cel).join(",")).join("\r\n") + "\r\n";
}

export function bewaren(k, s) {
  const { main, $, icoon } = k, alle = logins(k), codes = alle.filter((i) => i.totp), dag = new Date().toISOString().slice(0, 10);
  main.innerHTML = `${s.kop("Buiten de kluis bewaren")}<p class="bezig let-op">${icoon("let-op")}<span>Dit bestand is niet versleuteld. Wie het heeft, kan overal bij. Gooi het weg zodra je het niet meer nodig hebt.</span></p>
    <div class="keuzes ruim"><button type="button" class="keuze" id="csv" ${alle.length ? "" : "disabled"}>${icoon("tabel")}<span><b>Alles als tabel</b><small>Voor een browser of een ander wachtwoordprogramma (csv)</small></span></button><button type="button" class="keuze" id="adres" ${codes.length ? "" : "disabled"}>${icoon("klok")}<span><b>Alleen de inlogcodes</b><small>Voor een andere authenticator (txt)</small></span></button></div>
    <p class="muted">Je kluis zelf zit al in de back-ups van je cloud, en daar staat hij wel versleuteld in.</p>`;
  $("#terug").onclick = () => s.naar();
  const doe = (naam, tekst, soort) => async () => { try { if (await k.bewaarBuiten(naam, new Blob([tekst()], { type: soort }))) s.zeg("Bewaard. Dit bestand is niet versleuteld.", 6000); } catch (err) { s.zeg(err.message); } };
  $("#csv").onclick = doe(`wachtwoorden-${dag}.csv`, () => alsCsv(alle), "text/csv"); $("#adres").onclick = doe(`inlogcodes-${dag}.txt`, () => `${alsAdressen(codes)}\n`, "text/plain");
}
