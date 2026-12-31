/**
 * Startpunt. Drie modi:
 *  1. Losse server (geen cluster.json): zoals voorheen.
 *  2. Nieuwe cloudserver (BOOTSTRAP_URL + JOIN_TOKEN): haalt versleutelde configuratie op, herstelt data, sluit aan.
 *  3. Clusternode (cluster.json aanwezig): data-node of witness.
 * Een kastje thuis (KASTJE=1) maakt cluster.json zelf, bij de eerste start (kastje/begin.ts), en is daarna 3.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { maakPlaats, nodigVoorHerstel, ruimKopieen } from "./cluster/plaats.js";
import { houdVrij, schijfmeter } from "./schijfruimte.js";
import { stopNetjes, vangFouten } from "./afronden.js";
import { logdoos, startLogboek } from "./centraallog/vang.js";
import { onthoudGezond, redJezelf, ruimDubbele, ruimHalveKopieen } from "./cluster/redding.js";

const DATA_DIR = path.resolve(process.env.DATA_DIR ?? "./data");
process.env.DATA_DIR = DATA_DIR;
fs.mkdirSync(DATA_DIR, { recursive: true });

async function bootstrap(cfgFile: string) {
  const { fetchUrl } = await import("./cluster/stores.js");
  const { deriveKey, openJson } = await import("./cluster/crypto.js");
  const { STARTVAKKEN, writeClusterConfig } = await import("./cluster/config.js");
  const url = process.env.BOOTSTRAP_URL!;
  const token = process.env.JOIN_TOKEN!;
  console.log("🌱 Nieuwe node: configuratie ophalen…");
  const deadline = Date.now() + 60 * 60_000;
  for (;;) {
    const buf = await fetchUrl(url).catch(() => null);
    if (buf) {
      const slot = deriveKey(Buffer.from(token, "hex"), "bootstrap"), open = (vak: string) => { try { return openJson<import("./cluster/config.js").ClusterConfig>(slot, buf, vak); } catch { return null; } };
      const cfg = STARTVAKKEN.reduce<ReturnType<typeof open>>((c, vak) => c ?? open(vak), null);
      if (!cfg) throw new Error("De startgegevens zijn niet te openen");
      writeClusterConfig(cfgFile, cfg);
      return;
    }
    if (Date.now() > deadline) throw new Error("Configuratie niet binnen een uur beschikbaar");
    await new Promise((r) => setTimeout(r, 3000));
  }
}

async function restoreIfNeeded(cfg: import("./cluster/config.js").ClusterConfig) {
  const dbFile = path.join(DATA_DIR, "eigen-cloud.sqlite");
  const marker = path.join(DATA_DIR, "restore-pending");
  if (fs.existsSync(marker)) {
    // Oude database bewaren (kan niet-gerepliceerde wijzigingen van een afgezette leider bevatten).
    const dir = path.join(DATA_DIR, "orphans", String(Date.now()));
    fs.mkdirSync(dir, { recursive: true });
    for (const suffix of ["", "-wal", "-shm"]) if (fs.existsSync(dbFile + suffix)) fs.renameSync(dbFile + suffix, path.join(dir, path.basename(dbFile) + suffix));
    fs.copyFileSync(marker, path.join(dir, "reden.json"));
    console.warn(`📦 Oude database bewaard in ${dir}`);
  }
  const { voorHerstel } = await import("./cluster/herkomst.js");
  const { restoreFromAny, listAlle } = await import("./cluster/backup.js");
  const { keysFor } = await import("./cluster/config.js");
  const stores = voorHerstel(cfg);
  const keys = keysFor(cfg);

  if (fs.existsSync(dbFile)) {
    // Een database zonder replicatiegegevens is nooit "al aanwezig" als er een back-up bestaat (bijv. een leeg bestand).
    const Database = (await import("better-sqlite3")).default;
    const d = new Database(dbFile, { readonly: true });
    const replicated = !!d.prepare("SELECT 1 FROM sqlite_master WHERE name = '_changelog'").get();
    const hasData = (["messages", "events", "photos", "files"] as const).some((t) => { try { return !!d.prepare(`SELECT 1 FROM ${t} LIMIT 1`).get(); } catch { return false; } });
    d.close();
    let backupExists = false;
    if (!replicated) for (const s of stores) { try { if ((await listAlle(s)).length) { backupExists = true; break; } } catch { /* */ } }
    if (replicated || !backupExists) { fs.rmSync(marker, { force: true }); return; }
    const dir = path.join(DATA_DIR, "orphans", `onvolledig-${Date.now()}`);
    fs.mkdirSync(dir, { recursive: true });
    for (const suffix of ["", "-wal", "-shm"]) if (fs.existsSync(dbFile + suffix)) fs.renameSync(dbFile + suffix, path.join(dir, path.basename(dbFile) + suffix));
    console.warn(`📦 Database zonder clustergegevens${hasData ? " (met data)" : ""} apart gezet in ${dir}; herstellen uit back-up`);
  }
  ruimHalveKopieen(DATA_DIR);
  const { openLoket } = await import("./cluster/opstart.js"), { VERSION } = await import("./version.js");
  const loket = await openLoket({ id: cfg.nodeId, version: VERSION(), clusterPort: Number(process.env.CLUSTER_PORT ?? cfg.clusterPort), httpPort: Number(process.env.HTTP_PORT ?? 3000) });
  let nodig = 0; // zoveel moet er vrij zijn; volgt uit wat er in de opslag staat, en uit een poging die niet paste
  for (let attempt = 1; ; attempt++) {
    const r0 = schijfmeter.ruimte(DATA_DIR);
    if (r0 && (attempt === 1 || loket.vol)) {
      // Eerst ruimte maken, dan pas beginnen: een schijf die tijdens het terughalen volloopt helpt niemand.
      const n = await nodigVoorHerstel(stores), over = houdVrij(r0.totaal);
      if (n) {
        const past = await maakPlaats({ map: DATA_DIR, stores, dbKey: keys.db!, doel: Math.max(nodig, n.ruim + over), herstel: { stores: stores.slice(0, cfg.stores.length), key: keys.blobs!, minstens: Math.max(nodig, n.minstens + over) } });
        const vrij = schijfmeter.ruimte(DATA_DIR)?.vrij ?? Infinity, vol = !past && vrij < Math.max(nodig, n.minstens + over);
        if (vol) {
          if (!loket.vol) console.warn(`💽 Te weinig ruimte om de gegevens terug te halen: ${(vrij / 1e9).toFixed(1)} GB vrij, minstens ${(Math.max(nodig, n.minstens + over) / 1e9).toFixed(1)} GB nodig. Geef de server een grotere schijf, of zet je cloud met je herstelblad terug op een nieuwe server. Wachten tot er ruimte is…`);
          loket.vol = true;
          await new Promise((res) => setTimeout(res, process.env.CLUSTER_FAST === "1" ? 1000 : 30_000));
          continue;
        }
      }
      loket.vol = false;
    }
    const vooraf = schijfmeter.ruimte(DATA_DIR)?.vrij ?? 0;
    const r = await restoreFromAny(stores, keys.db!, dbFile).catch((e) => {
      console.error("Herstel mislukt:", e.message);
      if (e.code === "ENOSPC") { loket.vol = true; nodig = Math.max(nodig, vooraf + 256 * 1024 ** 2); } // meer dan er nu was
      return undefined;
    });
    // Een opslag gaf even geen antwoord en kan nieuwer zijn dan wat we nu hebben: een halve minuut volhouden, dan verder met wat er is.
    // Leidt er al een andere server, dan geeft die de rest door en is kort proberen genoeg: elke keer haalt alles opnieuw op.
    if (r?.errors && attempt < (cfg.bootstrapLeader ? 10 : 3)) { await new Promise((res) => setTimeout(res, 3000)); continue; }
    if (r) {
      console.log(`♻️  Hersteld uit ${r.store}: snapshot ${r.snapshot} + ${r.applied} wijzigingen → seq ${r.seq}`);
      break;
    }
    // Alleen leeg beginnen als elke opslag zegt dat er niets is; geen antwoord is iets anders (undefined): dan wachten we.
    if (cfg.bootstrapLeader && r === null && !cfg.herkomst?.length) { console.log("Geen back-up gevonden: nieuw, leeg cluster."); break; }
    if (attempt % 10 === 1) console.log("Wachten op een snapshot in de opslag…");
    await new Promise((res) => setTimeout(res, 3000));
  }
  fs.rmSync(marker, { force: true }); fs.rmSync(path.join(DATA_DIR, "nood-gelezen.json"), { force: true });
  await ruimDubbele(DATA_DIR, dbFile).catch((e) => console.warn("oude databases:", (e as Error).message));
  await loket.dicht();
}

async function main() {
  // Docker vraagt met SIGTERM om te stoppen. Zonder antwoord wacht hij tien seconden, en lijkt het bij het opstarten op een storing (druk.ts).
  vangFouten();
  await startLogboek(DATA_DIR);
  process.on("SIGTERM", () => void stopNetjes());
  if (process.env.NODE_ID && !process.env.CLUSTER_CONFIG) delete process.env.CLUSTER_CONFIG;
  const cfgFile = process.env.CLUSTER_CONFIG || path.join(DATA_DIR, "cluster.json");
  if (!fs.existsSync(cfgFile) && process.env.BOOTSTRAP_URL) await bootstrap(cfgFile);
  // Een kastje thuis dat nog niemand in gebruik nam: eerst vragen wie de eigenaar is (kastje/begin.ts).
  if (process.env.KASTJE === "1" && !fs.existsSync(cfgFile)) await (await import("./kastje/begin.js")).begin(cfgFile, DATA_DIR, Number(process.env.HTTP_PORT ?? 3000));

  if (!fs.existsSync(cfgFile)) {
    // ── Losse server ──
    const { config } = await import("./config.js");
    const { buildApp } = await import("./server.js");
    const { startSmtpServer } = await import("./mail/smtp.js");
    const app = await buildApp();
    (await import("./db.js")).sluitInstellingen();
    await app.listen({ port: config.httpPort, host: "0.0.0.0" });
    (await import("./warm.js")).houdWarm();
    console.log(`🌐 Web/API op http://localhost:${config.httpPort}`);
    if (process.env.DISABLE_SMTP !== "1") startSmtpServer();
    if (process.env.DISABLE_IMAP !== "1") await startMailClients();
    // Losse server: elk kwartier controleren en bij veranderingen een melding sturen.
    const health = await import("./health.js");
    const { getSetting } = await import("./db.js");
    setInterval(async () => {
      try {
        const checks = await health.runChecks(null);
        const prev = health.previousHealth();
        const { worse, fixed } = health.isMailNoticeDue(prev, checks);
        health.rememberHealth(checks);
        (await import("./meldingen/rondes.js")).meldGezondheid(prev, checks);
        const to = getSetting("alert_email");
        if (to && Object.keys(prev).length && (worse.length || fixed.length)) {
          const { sendNotice } = await import("./mail/send.js");
          await sendNotice(to, worse.length ? `Eigen Cloud: ${worse.length} aandachtspunt(en)` : "Eigen Cloud: alles weer in orde", health.noticeText(worse, fixed, null));
        }
      } catch (e) { console.error("health:", e); }
    }, 15 * 60_000).unref();
    // Gmail-koppeling (als die aan staat): elke minuut een ronde.
    const { tickGmail } = await import("./gmail/sync.js");
    const gmailTick = () => { if ((getSetting("gmail_mode") ?? "uit") !== "uit") tickGmail(); };
    setInterval(gmailTick, 60_000).unref();
    setTimeout(gmailTick, 5_000).unref();
    // Andere postvakken kopiëren: elke minuut kijken wie er aan de beurt is.
    const { tickKopie } = await import("./mail/kopie.js");
    setInterval(tickKopie, 60_000).unref();
    setTimeout(tickKopie, 5_000).unref();
    return;
  }

  const { loadClusterConfig, keysFor } = await import("./cluster/config.js");
  const { deriveKey } = await import("./cluster/crypto.js");
  const cfg = loadClusterConfig(cfgFile);
  logdoos()?.heet(cfg.nodeId);
  const keys = keysFor(cfg);
  if (keys.master) {
    process.env.SESSION_SECRET ||= deriveKey(keys.master, "session").toString("hex");
    process.env.ICAL_TOKEN ||= deriveKey(keys.master, "ical").toString("hex").slice(0, 32);
  }
  if (cfg.vorigeGeheimen?.length) process.env.SESSION_SECRET_VORIGE = cfg.vorigeGeheimen.join(",");
  for (const [k, v] of Object.entries(cfg.appEnv)) process.env[k] ??= v;
  // Een tijdelijke server van een oefening haalt hier eerst je cloud terug en doet daarna het netwerk dicht.
  const oefening = cfg.oefening ? await (await import("./cluster/oefening/server.js")).begin(cfg, cfgFile, DATA_DIR) : null;

  if (cfg.kind === "witness") {
    // Een getuige kent de hoofdsleutel niet en heeft geen sessies, maar config.ts weigert in productie te starten zonder dit geheim.
    process.env.SESSION_SECRET ||= crypto.randomBytes(32).toString("hex");
    const { ClusterService } = await import("./cluster/service.js");
    const svc = new ClusterService(cfg, cfgFile, DATA_DIR);
    await svc.start();
    (await import("./cluster/updates.js")).houdBewijsBij();
    console.log(`👁️  Witness ${cfg.nodeId} actief op poort ${process.env.CLUSTER_PORT ?? cfg.clusterPort}`);
    return;
  }

  ruimKopieen(DATA_DIR);
  await redJezelf(cfg, DATA_DIR);
  // Eerst herstellen, pas daarna modules laden die de database openen.
  await restoreIfNeeded(cfg);
  (await import("./warm.js")).houdWarm();
  const { ClusterService } = await import("./cluster/service.js");
  const svc = new ClusterService(cfg, cfgFile, DATA_DIR);
  await svc.start();
  onthoudGezond(svc, DATA_DIR);
  (await import("./cluster/updates.js")).houdBewijsBij();
  const { setClusterService } = await import("./cluster/routes.js");
  setClusterService(svc);
  const { blobFetcher } = await import("./blobs.js");
  blobFetcher.fetch = (rel, mens) => { if (mens && svc.elders.has(rel)) svc.terug.gevraagd.add(rel); return svc.fetchBlob(rel, undefined, false); };
  const { clusterHealth } = await import("./settingsRoutes.js");
  clusterHealth.info = () => svc.healthInfo();
  clusterHealth.fix = (a) => svc.healthFix(a);
  const { dienst, vraagDienst } = await import("./meekijken/dienst.js");
  dienst.vraag = (bewijs) => vraagDienst(svc.getSetting("dienst_report"), bewijs);
  const { kostenBron } = await import("./kosten.js");
  kostenBron.stand = (vers) => svc.kostenStand(vers);
  kostenBron.verbruik = (maand) => svc.kostenVerbruik(maand);
  const { maanden, rekeningVan } = await import("./cluster/verbruik.js");
  kostenBron.maanden = () => maanden(svc);
  kostenBron.rekening = (id) => rekeningVan(svc, id);
  const { vooruitFeiten, dagenVoor } = await import("./cluster/kostenvooruit.js");
  kostenBron.vooruit = () => vooruitFeiten(svc);
  kostenBron.dagen = (soort, id) => dagenVoor(svc, soort, id);
  const { goedkoperFeiten } = await import("./cluster/kostengoedkoper.js");
  kostenBron.goedkoper = async () => goedkoperFeiten(svc, await svc.kostenStand(false));
  // In een eigen container zet Docker de cloud na het stoppen meteen weer aan (restart: unless-stopped).
  if (process.env.NODE_ENV === "production" && fs.existsSync("/.dockerenv")) {
    const { bewakingBron } = await import("./bewaking.js");
    bewakingBron.herstart = () => { svc.event("herstart", "Je cloud is opnieuw gestart op verzoek"); void stopNetjes(); };
    (await import("./cluster/vastwacht.js")).vastBron.herstart = () => void stopNetjes();
  }
  const { timeMachine } = await import("./cluster/timemachine.js");
  timeMachine.svc = svc;

  const { config } = await import("./config.js");
  const { buildApp } = await import("./server.js");
  const { startSmtpServer } = await import("./mail/smtp.js");
  const app = await buildApp();
  await app.listen({ port: config.httpPort, host: "0.0.0.0" });
  if (process.env.DISABLE_SMTP !== "1") startSmtpServer();
  if (process.env.DISABLE_IMAP !== "1") await startMailClients();
  oefening?.(svc, config.httpPort);
  console.log(`🐌 Data-node ${cfg.nodeId}: web ${config.httpPort}, mail ${config.smtpPort}, cluster ${process.env.CLUSTER_PORT ?? cfg.clusterPort}`);
}

/** IMAP en versturen voor mailprogramma's. Op een nieuwe server komt het certificaat pas na het opstarten: dan kijken we elke minuut of het er is. */
async function startMailClients() {
  const { startImapServer } = await import("./mail/imap/server.js");
  const { startSubmissionServer } = await import("./mail/submission.js");
  let lezen = false, versturen = false;
  const start = () => { try { lezen ||= !!startImapServer(); versturen ||= !!startSubmissionServer(); } catch (e) { console.error("mailprogramma's:", (e as Error).message); } return lezen && versturen; };
  if (start()) return;
  console.log("📭 Mailprogramma's kunnen er nog niet bij: nog geen certificaat voor het mailadres");
  const t = setInterval(() => { if (start()) clearInterval(t); }, 60_000); t.unref();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
