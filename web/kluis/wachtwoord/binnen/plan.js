/**
 * Wat er met een binnengehaald bestand gebeurt, voordat er iets verandert. Hetzelfde bestand nog een keer binnenhalen geeft niets dubbel:
 *  - een item met hetzelfde nummer van dezelfde bron is hetzelfde item. Wat alleen in de bron veranderde nemen we over, wat je alleen hier
 *    veranderde blijft. Veranderde hetzelfde op beide plekken, dan blijft wat hier staat en komt wat in de bron staat bij de eerdere versies;
 *  - zonder nummer (een csv) is het hetzelfde als naam of website, gebruiker en wachtwoord gelijk zijn. Wat hier nog leeg is wordt aangevuld;
 *  - een inlogcode komt bij de login waar hij hoort;
 *  - wat je hier in de prullenbak gooide komt niet terug.
 */
import { codesVan, inhoudVan, MAX, passend, schoon, siteNaam, SOORT, VELDEN, verschil, versieErbij, vingerVan, wijzig, zelfdeInhoud } from "../login.js";
import { zelfdeSleutel } from "../totp.js";

const klein = (s) => String(s ?? "").trim().toLowerCase(), leeg = (w) => (Array.isArray(w) ? !w.length : !w);
/** Twee notities met dezelfde naam zijn pas hetzelfde als de tekst dat ook is. */
const zelfdeLogin = (a, b) => (a.gebruiker || a.wachtwoord || b.wachtwoord || a.notitie === (b.notitie ?? "")) && klein(a.gebruiker) === klein(b.gebruiker) && (a.wachtwoord === b.wachtwoord || !a.wachtwoord || !b.wachtwoord) && (klein(a.naam) === klein(b.naam) || a.sites.some((x) => (b.sites ?? []).some((y) => siteNaam(x) === siteNaam(y)))) && (!a.totp || !b.totp || zelfdeSleutel(a.totp, b.totp));
/** Dezelfde inlogcode is pas dezelfde login als er niets botst: anders raakte je een tweede naam of wachtwoord ongemerkt kwijt. */
const botstNiet = (a, b) => ["gebruiker", "wachtwoord"].every((x) => !a[x] || !b[x] || (x === "gebruiker" ? klein(a[x]) === klein(b[x]) : a[x] === b[x]));
/** Herstelcodes die er nog niet stonden erachter. */
const codesErbij = (nu, erbij) => { const er = new Set(codesVan({ codes: nu }).map((c) => c.code)); return [nu, ...codesVan({ codes: erbij }).filter((c) => !er.has(c.code)).map((c) => (c.op ? `✓ ${c.code}` : c.code))].filter(Boolean).join("\n").slice(0, MAX.codes); };
/** Wat hier leeg is krijgt wat het bestand heeft. Een notitie die verschilt komt erachter. */
function vulAan(hier, daar) {
  const uit = {}; for (const v of ["gebruiker", "wachtwoord", "totp"]) if (leeg(hier[v]) && !leeg(daar[v])) uit[v] = daar[v];
  const namen = new Set((hier.sites ?? []).map(siteNaam)), sites = daar.sites.filter((x) => !namen.has(siteNaam(x))); if (sites.length) uit.sites = [...(hier.sites ?? []), ...sites].slice(0, MAX.sites);
  if (daar.notitie && !(hier.notitie ?? "").includes(daar.notitie)) uit.notitie = [hier.notitie, daar.notitie].filter(Boolean).join("\n\n").slice(0, MAX.notitie);
  if (daar.codes) { const c = codesErbij(hier.codes ?? "", daar.codes); if (c !== (hier.codes ?? "")) uit.codes = c; }
  if (!hier.map && daar.map) uit.map = daar.map; if (uit.wachtwoord && daar.wwSinds) uit.wwSinds = daar.wwSinds;
  return uit;
}

/**
 * `gelezen` = wat lees() gaf, `items` = alle items van de kluis (ook de prullenbak). Geeft { schrijf: [{ oud, inhoud, id }], nieuw, bij, stond, weg, stuk }:
 * nieuw, aangevuld of bijgewerkt, stond er al, blijft weg, en niet te bewaren. `versies` = hoeveel eerdere versies er blijven.
 */
export async function maakPlan(gelezen, items, { versies = 10, nu = Date.now() } = {}) {
  const logins = items.filter((i) => i.soort === SOORT), uit = { schrijf: [], nieuw: 0, bij: 0, stond: 0, weg: 0, stuk: 0 }, er = new Map(logins.filter((i) => !i.weg).map((i) => [i.id, i])), wijzigt = new Map();
  const nummer = (b) => (b?.id ? `${b.s}/${b.id}` : null), opNummer = new Map(), weg = new Set(); for (const i of logins) for (const b of i.bron ?? []) { const n = nummer(b); if (i.weg) weg.add(n); else opNummer.set(n, i.id); }
  // Zoeken op gebruikersnaam: met duizenden logins alles met alles vergelijken duurt te lang.
  const opGebruiker = new Map(), erin = (i) => { const g = klein(i.gebruiker); if (!opGebruiker.has(g)) opGebruiker.set(g, new Set()); opGebruiker.get(g).add(i.id); }; er.forEach(erin);
  const zet = (id, oud, inhoud) => { wijzigt.set(id, { id, oud, inhoud }); er.set(id, { ...inhoud, id }); erin(er.get(id)); };
  for (const x of gelezen.items) {
    let v; try { v = schoon(x); } catch { uit.stuk++; continue; }
    const bronnen = [x.id ? { s: gelezen.bron, id: x.id } : null, x.anders].filter(Boolean), v_ = await vingerVan(v), meer = { ...(x.map ? { map: x.map } : {}), ...(x.favoriet ? { favoriet: true } : {}) }, merk = bronnen.map((b) => ({ ...b, v: v_ }));
    const id = bronnen.map((b) => opNummer.get(nummer(b))).find(Boolean), zelf = id && er.get(id);
    if (zelf) {
      const b = zelf.bron.find((y) => bronnen.some((z) => nummer(z) === nummer(y)));
      const andere = [...zelf.bron.filter((y) => !bronnen.some((z) => nummer(z) === nummer(y))), ...merk];
      const daar = b.v === v_ || zelfdeInhoud(zelf, v) ? [] : verschil(b.v, v_); if (!daar.length) { uit.stond++; continue; }
      const hier = verschil(b.v, await vingerVan(zelf)), beide = daar.filter((n) => hier.includes(n)), over = Object.fromEntries(daar.filter((n) => !hier.includes(n)).map((n) => [n, v[n]])), was = wijzigt.get(id)?.oud ?? zelf;
      let nieuw = Object.keys(over).length ? wijzig(zelf, { ...over, ...("wachtwoord" in over && x.wwSinds ? { wwSinds: x.wwSinds } : {}) }, { max: versies, door: gelezen.naam, nu }) : kaal(zelf);
      if (beide.length) nieuw = versieErbij(nieuw, v, { max: versies, door: gelezen.naam, nu });
      zet(id, was, { ...nieuw, bron: andere }); uit.bij++; continue;
    }
    if (bronnen.some((b) => weg.has(nummer(b)))) { uit.weg++; continue; }
    const kandidaten = [...(opGebruiker.get(klein(v.gebruiker)) ?? [])].map((k) => er.get(k)), alleenCode = v.totp && !v.wachtwoord;
    let bij = (v.totp && [...er.values()].find((i) => i.totp && zelfdeSleutel(i.totp, v.totp) && botstNiet(i, v))) || (alleenCode ? null : kandidaten.find((i) => klein(i.gebruiker) === klein(v.gebruiker) && zelfdeLogin(v, { ...i, sites: i.sites ?? [] }) && !(i.bron?.some((b) => bronnen.some((z) => z.s === b.s)))));
    if (!bij && alleenCode) { const p = passend([...er.values()], v, true); if (p.length === 1) bij = p[0]; }
    if (bij) {
      const erbij = vulAan(bij, v), was = wijzigt.has(bij.id) ? wijzigt.get(bij.id).oud : bij; if (!Object.keys(erbij).length) { uit.stond++; if (merk.length) zet(bij.id, was, { ...kaal(bij), bron: [...(bij.bron ?? []), ...merk] }); continue; }
      const { gemaakt, ...rest } = erbij; zet(bij.id, was, { ...wijzig(bij, rest, { max: versies, door: gelezen.naam, nu }), ...(merk.length ? { bron: [...(bij.bron ?? []), ...merk] } : {}) }); uit.bij++; continue;
    }
    const nieuw = crypto.randomUUID(), vroeger = (x.versies ?? []).filter((h) => VELDEN.some((k) => !leeg(h[k]))).map((h) => ({ ...inhoudVan(h), van: h.van, tot: h.tot, door: h.door }));
    zet(nieuw, null, { ...wijzig(null, { ...v, ...meer, wwSinds: x.wwSinds || undefined, ...(x.gemaakt ? { gemaakt: x.gemaakt } : {}), ...(vroeger.length ? { versies: vroeger } : {}) }, { max: versies, nu }), herkomst: gelezen.naam, ...(merk.length ? { bron: merk } : {}) });
    for (const b of bronnen) opNummer.set(nummer(b), nieuw); uit.nieuw++;
  }
  uit.schrijf = [...wijzigt.values()]; return uit;
}
const kaal = ({ id, versie, delen, weg, ...inhoud }) => inhoud;
