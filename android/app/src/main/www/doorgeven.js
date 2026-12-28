/** "Probleem kopiëren" op het scherm "Je cloud is niet bereikbaar". De cloud zelf kan dan niets vertellen; de telefoon weet wel waarom niet. */
import { kopieer, rapport } from "/shared/probleem.js";

const app = window.EigenPhone, knop = document.querySelector("#doorgeven");
let laatst = null;
window.addEventListener("eigenphone", (e) => { if (e.detail?.type === "bereikbaar") laatst = { ...e.detail, at: Date.now() }; });

knop.hidden = typeof app?.kopieer !== "function";
knop.addEventListener("click", async () => {
  let i = null; try { i = JSON.parse(app.info()); } catch { /* dan zonder */ }
  const p = { at: laatst?.sinds || laatst?.at || Date.now(), tekst: "Je cloud is niet bereikbaar" };
  const tekst = rapport({ p, versies: [
    ["Adres", i?.cloud], ["Waarom", laatst ? laatst.waarom ?? "" : "nog niet gekeken"], ["Internet op de telefoon", laatst && (laatst.internet ? "ja" : "nee")], ["Laatst gekeken", laatst && new Date(laatst.at).toISOString()],
    ["App", i && `versie ${i.version}, ${i.device}, Android ${i.android}`], ["Laatst opgehaald", i?.sync?.last ? new Date(i.sync.last).toISOString() : ""],
  ], telefoon: [["Ophalen", i?.sync?.error], ["Foutlogboek", app.foutlog?.()]].filter(([, w]) => w) });
  knop.textContent = await kopieer(tekst, app) ? "Gekopieerd, plak het bij Claude" : "Kopiëren lukt hier niet";
});
