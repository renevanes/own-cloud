import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { lastSeqTerm } from "./changelog.js";
import { keysFor, loadClusterConfig } from "./config.js";
import { rpc } from "./transport.js";

/**
 * Voor een opdracht die buiten de server om in de database schrijft (set-password): vraagt de draaiende server of alles tot en met nu
 * op een tweede plek staat. Zonder dit kan "gelukt" op het scherm staan terwijl de wijziging bij een leiderwissel nog verdwijnt.
 * Een losse server heeft geen tweede plek: daar is schrijven genoeg.
 */
export async function wachtOpBevestiging(db: Database.Database, dataDir: string, maxMs = 20_000): Promise<boolean> {
  const bestand = process.env.CLUSTER_CONFIG || path.join(dataDir, "cluster.json");
  if (!fs.existsSync(bestand)) return true;
  const cfg = loadClusterConfig(bestand), sleutel = keysFor(cfg).cluster;
  // De server is voor het eerst aan het starten en houdt nog niet bij wat er verandert: dan staat dit zeker nog niet op een tweede plek.
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = '_changelog'").get()) return false;
  const { seq, term } = lastSeqTerm(db);
  const adressen = [`http://127.0.0.1:${process.env.CLUSTER_PORT ?? cfg.clusterPort}`, cfg.advertise.clusterUrl];
  for (const einde = Date.now() + maxMs; Date.now() < einde; await new Promise((r) => setTimeout(r, 500))) {
    for (const adres of adressen) {
      const r = await rpc<{ ok: boolean; kwijt?: boolean }>(sleutel, adres, { type: "bevestig", seq, term }, 7000).catch(() => null);
      if (r?.ok) return true;
      if (r?.kwijt) return false;
      if (r) break;
    }
  }
  return false;
}
