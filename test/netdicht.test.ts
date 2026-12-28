/** Een teruggehaalde cloud praat met niemand: geen enkele manier van verbinden komt nog naar buiten, dit toestel zelf wel. */
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import nodemailer from "nodemailer";
import { openNetwerk, sluitNetwerk } from "../src/cluster/netdicht.js";
import { request } from "../src/verkeer.js";

const DICHT = /geen verbinding met andere diensten/;
const reden = (e: any): string => [e?.message, e?.cause && reden(e.cause), ...(e?.errors ?? []).map(reden)].filter(Boolean).join(" ");
const belt = (s: net.Socket) => new Promise<void>((goed, fout) => { s.on("error", fout); s.on("connect", () => { s.destroy(); goed(); }); });

test("na sluitNetwerk komt niets meer naar buiten, behalve naar het ene adres dat mag", async (t) => {
  const server = http.createServer((_q, r) => r.end("hoi")); await new Promise<void>((k) => server.listen(0, "127.0.0.1", k));
  const poort = (server.address() as net.AddressInfo).port;
  t.after(() => { openNetwerk(); server.close(); });
  sluitNetwerk();
  // 192.0.2.1 is voor voorbeelden: daar antwoordt nooit iemand. Zonder slot zou dit dus blijven hangen, niet meteen weigeren.
  const pogingen: Record<string, () => Promise<unknown>> = {
    fetch: () => fetch("http://192.0.2.1/"), "fetch https": () => fetch("https://voorbeeld.invalid/"),
    undici: () => request("http://192.0.2.1/"), "undici https": () => request("https://voorbeeld.invalid/"),
    http: () => new Promise((g, f) => http.get("http://192.0.2.1/", g).on("error", f)), https: () => new Promise((g, f) => https.get("https://voorbeeld.invalid/", g).on("error", f)),
    socket: () => belt(net.connect(25, "192.0.2.1")), "socket met opties": () => belt(net.connect({ host: "voorbeeld.invalid", port: 993 })), "nieuwe socket": () => belt(new net.Socket().connect(25, "192.0.2.1")),
    tls: () => belt(tls.connect({ host: "192.0.2.1", port: 993 })), mail: () => nodemailer.createTransport({ host: "192.0.2.1", port: 25 }).verify(),
  };
  for (const [naam, poging] of Object.entries(pogingen)) await assert.rejects(poging, (e) => { assert.match(reden(e), DICHT, naam); return true; }, naam);

  // Dit toestel zelf blijft gewoon bereikbaar, op elke manier.
  assert.equal(await (await fetch(`http://127.0.0.1:${poort}/`)).text(), "hoi");
  assert.equal(await (await request(`http://localhost:${poort}/`)).body.text(), "hoi");
  await belt(net.connect(poort)); await belt(net.connect(poort, "127.0.0.1"));

  // Alleen het adres voor de uitkomst mag nog: dan probeert hij het echt, en geeft het adres zelf een fout.
  sluitNetwerk(["uitkomst.invalid"]);
  await assert.rejects(fetch("http://uitkomst.invalid/"), (e) => { assert.match(reden(e), /ENOTFOUND|EAI_AGAIN/); return true; });
  await assert.rejects(fetch("http://ander.invalid/"), (e) => { assert.match(reden(e), DICHT); return true; });
});

test("in een oefening mag de andere server er later bij, en het eigen adres gaat binnenlangs", async (t) => {
  const server = http.createServer((_q, r) => r.end("hoi")); await new Promise<void>((k) => server.listen(0, "127.0.0.1", k));
  const poort = (server.address() as net.AddressInfo).port, ook = new Set<string>();
  t.after(() => { openNetwerk(); server.close(); });
  sluitNetwerk([], ook, "192.0.2.7");
  assert.equal(await (await fetch(`http://192.0.2.7:${poort}/`)).text(), "hoi");
  await assert.rejects(fetch("http://ander.invalid/"), (e) => { assert.match(reden(e), DICHT); return true; });
  ook.add("ander.invalid"); await assert.rejects(fetch("http://ander.invalid/"), (e) => { assert.match(reden(e), /ENOTFOUND|EAI_AGAIN/); return true; });
});
