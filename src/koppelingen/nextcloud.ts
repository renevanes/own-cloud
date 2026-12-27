/**
 * Inloggen bij een Nextcloud (Login Flow v2): iemand vult alleen het adres in, logt in de browser in en geeft toegang. Nextcloud maakt dan zelf een
 * app-wachtwoord en geeft dat aan ons. Je eigen wachtwoord zien we nooit, en inloggen in twee stappen werkt gewoon.
 *   https://docs.nextcloud.com/server/latest/developer_manual/client_apis/LoginFlow
 */
import { haalOp, stuur, veiligAdres } from "../veiligophalen.js";
import { fout, type Velden, type Wachtend } from "./basis.js";

/** Waar de Nextcloud staat, ook als iemand het adres van een geopende map of de inlogpagina plakt. */
export function nextcloudAdres(v: Velden): string {
  let u: URL; try { u = new URL(v.adres); } catch { u = new URL("https://opslag.voorbeeld.nl/"); }
  return new URL(u.pathname.replace(/\/(?:index\.php|apps|login|settings|remote\.php)(?:\/.*)?$/, "/").replace(/\/?$/, "/"), u.origin).href;
}
/** Zo heet het app-wachtwoord in de lijst van Nextcloud. */
const KOP = { "User-Agent": "Eigen Cloud" };
export async function nextcloudInloggen(v: Velden): Promise<Wachtend> {
  const r = await haalOp(new URL("index.php/login/v2", nextcloudAdres(v)).href, { formulier: "", koppen: KOP, max: 64_000 });
  let b: { login?: string; poll?: { token?: string; endpoint?: string } } | undefined; try { b = JSON.parse(r.tekst) as typeof b; } catch { /* hieronder */ }
  if (r.status !== 200 || !b?.login || !b.poll?.token || !b.poll.endpoint) throw fout("Op dit adres vinden we geen Nextcloud waar je kunt inloggen. Klopt het adres?");
  // Een Nextcloud achter een tussenserver noemt soms een adres dat alleen daar bestaat. We blijven op het adres waar we het antwoord kregen.
  const hier = (adres: string) => { const u = new URL(adres, r.adres); return new URL(u.pathname + u.search, r.adres).href; }, waar = hier(b.poll.endpoint), sleutel = b.poll.token;
  let adres: string; try { adres = veiligAdres(b.login).href; } catch { adres = hier(b.login); }
  return { adres, elke: 3, tot: Date.now() + 19 * 60_000, kijk: async () => {
    const a = await stuur(waar, { methode: "POST", kop: { ...KOP, "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" }, inhoud: new URLSearchParams({ token: sleutel }).toString(), max: 64_000 });
    if (a.status === 404) return null;
    if (a.status !== 200) return "langzamer";
    const t = JSON.parse(a.data.toString("utf8")) as { loginName?: string; appPassword?: string }; if (!t.loginName || !t.appPassword) throw fout("Nextcloud gaf geen toegang. Probeer het opnieuw.");
    return { adres: nextcloudAdres({ adres: r.adres }), gebruiker: t.loginName, wachtwoord: t.appPassword };
  } };
}
/** Het app-wachtwoord dat Nextcloud voor ons maakte daar weer weghalen. */
export async function nextcloudWeg(v: Velden): Promise<void> {
  await stuur(new URL("ocs/v2.php/core/apppassword", nextcloudAdres(v)).href, { methode: "DELETE", kop: { ...KOP, "OCS-APIRequest": "true", Authorization: `Basic ${Buffer.from(`${v.gebruiker}:${v.wachtwoord}`).toString("base64")}` } });
}
