// taal: niet vertalen (hier staan alleen adressen)
import { hulpLink } from "./hulplink.js";
import { MENU } from "./menu.js";

/**
 * De uitleg op de openbare site (site/, scripts/hulp.ts): bij elk scherm van de app hoort een pagina. De app haalt hier het adres vandaan en de
 * site maakt met dezelfde regels de pagina's, dus ze kunnen niet uit elkaar lopen. test/hulp.test.ts kijkt na of elke pagina bestaat.
 *
 * Een nieuwe app of een nieuw scherm hoeft hier niet bij: een app heeft een pagina met zijn eigen naam, en een scherm hoort bij de lijst waar het in
 * staat (menu.js). Hier staat alleen welke lijst bij welke pagina hoort, en welk scherm ergens anders beter past.
 */
/** De lijsten van Instellingen. Hoort een lijst bij een app, dan hoort hij vanzelf bij die app. Leeg = het begin van de hulp. */
const LIJST = {
  begin: "", perapp: "", ik: "account", uiterlijk: "weergave", verbinden: "koppelen", bewaren: "opslag", overstap: "overstappen", blijftbij: "overstappen", mailover: "overstappen",
  mijncloud: "cloud", nieuw: "cloud", mensen: "mensen", beschermen: "regels", inrichtcloud: "inrichten", maildomein: "domein", plekken: "servers", onderhoud: "onderhoud", loopt: "onderhoud", hulp: "problemen",
};
const SCHERM = {
  meldingen: "meldingen", telefoon: "telefoon", inrichten: "beginnen", delen: "delen", verbonden: "delen", zekerheid: "zekerheid", beoordeling: "zekerheid", assistent: "assistent",
  veilig: "beveiliging", beveiliging: "beveiliging", veiligheid: "beveiliging", toestellen: "beveiliging", ineens: "beveiliging", versleuteling: "beveiliging", omgevingen: "omgevingen", meekijken: "problemen",
  kosten: "kosten", prijzen: "kosten", gezondheid: "onderhoud", contactgedrag: "contacten",
};
/** Schermen buiten Instellingen die anders heten dan hun pagina. */
const TAB = { nodes: "servers", meer: "apps", inloggen: "inloggen" };
/** Schermen onder Meer die geen app zijn; de rest van "#meer/…" is de pagina van een app. */
const MEER = { winkel: "apps", anderen: "apps", stijlen: "weergave", foto: "weergave" };
/** De delen van de Kluis die ook een eigen app zijn. */
const IN_KLUIS = ["wachtwoorden", "authenticator", "stamgegevens", "formulieren", "id-kopie", "reisverzoek"];

const lijstVan = new Map();
for (const [id, m] of Object.entries(MENU)) for (const r of [...m.regels, ...(m.voet ? [m.voet] : [])]) if (r.sec && (!lijstVan.has(r.sec) || !r.ook)) lijstVan.set(r.sec, id);
const vanLijst = (id) => LIJST[id] ?? MENU[id]?.tab ?? "";

/** De naam van de pagina bij een adres in de app, zoals "#mail", "#instellingen/toestellen" of "/kluis/#wachtwoorden". Leeg = het begin van de hulp. */
export function hulpPagina(adres) {
  const kluis = /^\/kluis\/(?:#([\w-]+))?/.exec(adres); if (kluis) return IN_KLUIS.includes(kluis[1]) ? kluis[1] : "kluis";
  const [tab, sub] = String(adres).replace(/^#/, "").split("/");
  if (tab === "instellingen") return SCHERM[sub] ?? (MENU[sub ?? "begin"] ? vanLijst(sub ?? "begin") : vanLijst(lijstVan.get(sub) ?? "begin"));
  if (tab === "meer" && sub) return MEER[sub.replace(/^stijl-.*/, "stijlen")] ?? sub;
  if (tab === "deel") return sub ?? "";
  return TAB[tab] ?? tab;
}
/** Het hele adres van de uitleg bij een scherm. */
export const hulpAdres = (adres, taal) => hulpLink(hulpPagina(adres), taal);
