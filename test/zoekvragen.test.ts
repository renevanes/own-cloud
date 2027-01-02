/**
 * Gewone zoekvragen en het scherm waar ze heen horen te wijzen. Vindt iemand iets niet, zet de vraag er dan bij en geef het scherm
 * een beter woord (src/wegwijzer/hulp.ts). Achter elke vraag staan de goede schermen, met een streepje ertussen.
 */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "zoekvragen-"));
process.env.DATA_DIR = tmp;
const { db } = await import("../src/db.js");
const { buildApp } = await import("../src/server.js"); await buildApp(); // zo zijn ook alle onderdelen en meldingen aangemeld
const { zoekWijzer } = await import("../src/wegwijzer/index.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const NL: [string, string][] = [
  ["wachtwoord wijzigen", "account|beveiliging"], ["donkere modus", "weergave|thema"], ["taal engels", "weergave"], ["lettergrootte", "weergave"],
  ["handtekening", "mailgemak"], ["vakantie melding", "mailgemak"], ["afwezig", "mailgemak"], ["iemand toevoegen", "gebruikers"],
  ["gezinslid toevoegen", "gebruikers|groepen"], ["map delen", "bestanden|delen"], ["agenda delen", "agenda|delen"],
  ["foto's automatisch opslaan", "telefoon"], ["foto back-up", "telefoon"], ["back-up maken", "backups|nodes"],
  ["back-up terugzetten", "tijdmachine|nodes"], ["verwijderde mail terughalen", "tijdmachine|mail"],
  ["prullenbak", "bestanden|fotos|mail|tijdmachine"], ["updates", "voortgang|nodes|onderhoud|telefoon"], ["versie", "telefoon|nodes"], ["wat is er nieuw", "watnieuw"], ["versiegeschiedenis", "watnieuw"],
  ["hoeveel ruimte heb ik nog", "opslaggebruik"], ["opslag vol", "opslaggebruik"], ["wat kost mijn cloud", "kosten"],
  ["server toevoegen", "plekken|nodes|clouds"], ["domein koppelen", "adressen|mail"], ["nieuw mailadres", "adressen|postvakken|mailstart"],
  ["alias", "adressen|mail|wegwerp"], ["spam", "mail|opslag|spam"], ["afzender blokkeren", "mail"], ["meldingen uit", "meldingen"],
  ["niet storen", "meldingen"], ["stille uren", "meldingen"], ["vingerafdruk", "telefoon|beveiliging"], ["app vergrendelen", "telefoon"],
  ["passkey", "beveiliging"], ["tweestapsverificatie", "beveiliging"], ["2fa", "beveiliging"], ["uitloggen op alle apparaten", "toestellen"],
  ["apparaat kwijt", "toestellen"], ["gmail importeren", "gmail|importeren|mailstart"], ["outlook mail", "mailprogramma|mailkopie|mailstart"],
  ["google foto's overzetten", "importeren"], ["contacten importeren", "importeren|contacten|bijhouden"], ["agenda van iphone", "telefoon|beveiliging|bijhouden"],
  ["caldav", "telefoon|beveiliging"], ["thunderbird", "mailprogramma"], ["imap instellen", "mailprogramma"],
  ["app wachtwoord", "telefoon|beveiliging|sleutels"], ["logo aanpassen", "huisstijl"], ["kleur veranderen", "thema|huisstijl"], ["thema kiezen", "thema"], ["andere stijl", "stijlen|thema"], ["ander lettertype", "thema"], ["skin", "stijlen|thema"],
  ["knoppen onderaan aanpassen", "indeling"], ["startscherm", "indeling"], ["widget", "telefoon|vandaag"], ["offline lezen", "offline"],
  ["alles downloaden", "gegevens"], ["account verwijderen", "account|gebruikers|vertrek"], ["overlijden", "nabestaanden"],
  ["wie kan bij mijn gegevens", "versleuteling|toegang|zekerheid|beoordeling|delen"], ["waar staan mijn gegevens", "zekerheid|nodes"],
  ["versleuteling", "versleuteling"], ["herstelsleutel", "nodes|telefoon|zekerheid|onderhoud"], ["storing", "bewaking|zekerheid"],
  ["trage cloud", "bewaking"], ["webhook", "seintjes"], ["api", "sleutels"], ["document scannen", "bestanden"],
  ["pdf samenvoegen", "pdf|bestanden|uitbreidingen"], ["herinnering", "taken|agenda|agendagedrag|meldingen"], ["boodschappenlijst", "taken|notities"],
  ["verjaardagen", "agenda|contacten"], ["werk en privé scheiden", "omgevingen"], ["cloud pauzeren", "achtergrond|onderhoud|nodes"],
  ["probleem melden", "probleem"], ["foutmelding doorgeven", "probleem"], ["help", "hulp"], ["nieuw wachtwoord voor mijn vrouw", "gebruikers"], ["printen", "agenda|mail|bestanden"],
  ["wat vraag ik de eigenaar", "watmag|hulp"],
  ["assistent uitzetten", "assistent"], ["gezichtsherkenning uit", "fotos"], ["wifi", "telefoon"],
];
const EN: [string, string][] = [
  ["change password", "account|beveiliging"], ["dark mode", "weergave|thema"], ["change theme", "thema"], ["skin", "stijlen|thema"], ["background colour", "thema"], ["font size", "weergave"], ["signature", "mailgemak"],
  ["out of office", "mailgemak"], ["add user", "gebruikers"], ["make a backup", "backups|nodes"], ["restore backup", "tijdmachine"],
  ["add server", "plekken|nodes|clouds"], ["connect domain", "adressen"], ["do not disturb", "meldingen"], ["lock the app", "telefoon"],
  ["2fa", "beveiliging"], ["lost phone", "toestellen"], ["app password", "beveiliging|gmail"], ["storage full", "opslaggebruik"],
  ["encryption", "versleuteling"], ["recovery key", "onderhoud"], ["work offline", "offline"], ["report a problem", "probleem"],
];

const eigenaar = { eigenaar: true, kosten: true, logboek: true, app: true, taal: "nl", delen: [] };
for (const [taal, vragen] of [["nl", NL], ["en", EN]] as const) test(`gewone vragen komen op het goede scherm uit (${taal})`, () => {
  const kwijt: string[] = [], lager: string[] = [];
  for (const [vraag, goed] of vragen) {
    const drie = zoekWijzer(vraag, { ...eigenaar, taal }, true).slice(0, 3).map(({ w }) => w), n = drie.findIndex((w) => new RegExp(`(^|[/#])(${goed})\\b`).test(w.naar));
    if (n) (n < 0 ? kwijt : lager).push(`${vraag}: ${drie.map((w) => `${w.naar} ${w.titel}`).join(" | ")}`);
  }
  assert.deepEqual(kwijt, [], "staat niet bij de eerste drie");
  assert.ok(lager.length <= 3, `te veel vragen met iets anders bovenaan:\n${lager.join("\n")}`);
});

test("wat alleen de eigenaar kan, staat niet in de zoekresultaten van een ander", () => {
  const lid = { ...eigenaar, eigenaar: false, kosten: false, logboek: false };
  for (const vraag of ["server toevoegen", "herstelsleutel", "domein koppelen"]) assert.ok(zoekWijzer(vraag, lid, true).every(({ w }) => !w.als.includes("eigenaar")), vraag);
});
