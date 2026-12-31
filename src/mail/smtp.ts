import { perBezoeker } from "../security/verbindingen.js";
import fs from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { SMTPServer } from "smtp-server";
import { config } from "../config.js";
import { deliverInbound, withEnvelope } from "./inbound.js";
import { OWNER_ID, recipientUser, wegwerpadres } from "../users.js";
import { onsDomein } from "../domeinen/index.js";
import { mailOutOpen } from "./slot.js";
import { alleenBinnen } from "../groepen/post.js";
import { runtime } from "../cluster/runtime.js";
import { isNotLeader } from "../cluster/fence.js";
import { boundedWork, reserveSpace } from "../work.js";
import { leesBericht, onleesbaar } from "./lezen.js";

const ONTVANGEN = 30, PER_AFZENDER = 10;
/** Zo lang mag het insturen van één bericht duren. Voor de proef te veranderen. */
export const ontvangst = { tijd: 15 * 60_000, /** Zo vaak kijken we of er een nieuw certificaat is. */ certificaat: 60_000 };

/**
 * Ontvangt inkomende mail (MX) voor de geconfigureerde domeinen.
 * Accepteert alleen ontvangers op eigen domeinen → geen open relay.
 */
export function startSmtpServer() {
  // Aannemen kost weinig, dus daar mogen er veel tegelijk van lopen. Een trage afzender houdt zo de mail van anderen niet op.
  let receiving = 0;
  const tegelijk = perBezoeker(PER_AFZENDER);
  const certFile = process.env.TLS_CERT_FILE;
  const keyFile = process.env.TLS_KEY_FILE;
  const leesTls = () => (certFile && keyFile && fs.existsSync(certFile) && fs.existsSync(keyFile) ? { cert: fs.readFileSync(certFile), key: fs.readFileSync(keyFile) } : null);
  let tls = leesTls();

  const past = perBezoeker(25);
  const server = new SMTPServer({
    name: config.hostname,
    banner: "eigen-cloud ESMTP",
    authOptional: true,
    disabledCommands: tls ? ["AUTH"] : ["AUTH", "STARTTLS"],
    ...(tls ?? {}),
    size: config.maxMessageBytes,
    logger: false,
    maxClients: 100,
    socketTimeout: 120_000,

    // Alleen een maximum per afzender, geen blokkade: die zou ook de mailservers van anderen kunnen raken (security/blokkade.ts).
    // 421 = kom later terug, dus er gaat geen mail verloren.
    onConnect(session, cb) { cb(past.erbij(session, session.remoteAddress) ? undefined : Object.assign(new Error("Te veel verbindingen tegelijk, probeer het later"), { responseCode: 421 })); },
    onClose(session) { past.dicht(session); },
    onRcptTo(address, _session, cb) {
      if (runtime.sleeping()) {
        const err = new Error("Tijdelijk niet beschikbaar, probeer later opnieuw") as Error & { responseCode: number };
        err.responseCode = 451;
        return cb(err);
      }
      const domain = address.address.split("@")[1]?.toLowerCase();
      if (!domain || !onsDomein(domain)) {
        const err = new Error("Relay niet toegestaan") as Error & { responseCode: number };
        err.responseCode = 550;
        return cb(err);
      }
      const wie = recipientUser(address.address);
      if (wie !== null && alleenBinnen(wie)) return cb(Object.assign(new Error("Dit adres neemt alleen mail aan van mensen binnen deze cloud"), { responseCode: 550 }));
      if (wie === null || (!mailOutOpen() && wegwerpadres(address.address.split("@")[0]))) {
        const err = new Error("Dit adres is niet actief") as Error & { responseCode: number };
        err.responseCode = 550;
        return cb(err);
      }
      cb();
    },

    onData(stream, session, cb) {
      if (receiving >= ONTVANGEN || !tegelijk.erbij(stream, session.remoteAddress)) { stream.resume(); return cb(Object.assign(new Error("Tijdelijk druk, probeer later"), { responseCode: 451 })); }
      receiving++;
      const grens = setTimeout(() => { for (const c of server.connections) if (c.session === session) c.close(); }, ontvangst.tijd);
      void (async () => {
        const releases: ReturnType<typeof reserveSpace>[] = [];
        let tmp: string | undefined;
        try {
          const users = new Set(session.envelope.rcptTo.map((r) => recipientUser(r.address) ?? OWNER_ID));
          for (const id of users) releases.push(reserveSpace(id, 0, { voor: "post" }));
          tmp = fs.mkdtempSync(path.join(config.dataDir, ".smtp-"));
          const file = path.join(tmp, "incoming.eml");
          let bytes = 0, reserved = 0;
          const budget = new Transform({ transform(chunk, _encoding, callback) {
            try {
              bytes += chunk.length;
              if (bytes > config.maxMessageBytes) throw Object.assign(new Error("Bericht te groot"), { responseCode: 552 });
              if (bytes > reserved) { reserved = Math.min(config.maxMessageBytes, bytes + 1024 ** 2); for (const release of releases) release.resize(reserved); }
              callback(null, chunk);
            } catch (e) { callback(e as Error); }
          } });
          await pipeline(stream, budget, fs.createWriteStream(file, { mode: 0o600 }));
          clearTimeout(grens);
          if (stream.sizeExceeded) throw Object.assign(new Error("Bericht te groot"), { responseCode: 552 });
          await boundedWork("mail-aannemen", 2, () => verwerk(file), ONTVANGEN);
          cb();
        } catch (e) {
          if (!onleesbaar(e)) console.error("Opslaan inkomende mail mislukt:", e);
          const err = new Error("Tijdelijke fout, probeer later") as Error & { responseCode: number };
          err.responseCode = (e as { responseCode?: number }).responseCode === 552 ? 552 : onleesbaar(e) ? 554 : 451;
          if (err.responseCode === 552) err.message = "Bericht te groot";
          if (err.responseCode === 554) err.message = "Dit bericht is niet te lezen";
          stream.resume();
          cb(err);
        } finally {
          clearTimeout(grens); tegelijk.dicht(stream);
          for (const release of releases) release();
          if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
          receiving--;
        }
      })();

      async function verwerk(file: string) {
        const clean = (s: string) => String(s ?? "").replace(/[\r\n]/g, "");
        const header = `Received: from ${clean(session.clientHostname)} ([${clean(session.remoteAddress)}]) by ${config.hostname}; ${new Date().toUTCString()}\r\n`;
        // De ontvangers (envelop) gaan mee, zodat elke gebruiker zijn eigen kopie krijgt; ook via de secundaire MX.
        const van = { ip: session.remoteAddress, helo: session.clientHostname, sender: session.envelope.mailFrom && session.envelope.mailFrom.address || "" };
        const raw = withEnvelope(Buffer.concat([Buffer.from(header), fs.readFileSync(file)]), session.envelope.rcptTo.map((r) => r.address), van);
        if (runtime.enabled && !runtime.isLeader()) {
          await leesBericht(raw); // is het niet te lezen, dan hoort de afzender dat nu
          // Secundaire MX: veilig op schijf, wordt doorgegeven aan de leider.
          if (!(await runtime.spool(raw))) throw new Error("Wachten op de primaire MX");
          return;
        }
        try {
          await deliverInbound(raw, { ...van, recipients: session.envelope.rcptTo.map((r) => r.address) });
          if (runtime.enabled && !(await runtime.waitDurable())) throw new Error("Bericht nog niet duurzaam bevestigd");
        } catch (e) {
          if (!runtime.enabled || !isNotLeader(e)) throw e;
          if (!(await runtime.spool(raw))) throw new Error("Wachten op de primaire MX");
        }
      }
    },
  });

  server.on("error", (e) => console.error("SMTP-fout:", e.message));
  // Op een nieuwe server komt het certificaat pas na het opstarten, en daarna komt er om de paar weken een nieuw. Zonder dit bood de server geen versleuteling aan, of een verlopen certificaat.
  const ververs = setInterval(() => {
    try {
      const nieuw = leesTls();
      if (!nieuw || tls?.cert.equals(nieuw.cert)) return;
      server.updateSecureContext(nieuw); server.options.disabledCommands = ["AUTH"]; tls = nieuw;
    } catch { /* half weggeschreven: volgende keer */ }
  }, ontvangst.certificaat); ververs.unref();
  server.listen(config.smtpPort, () => console.log(`📨 SMTP luistert op poort ${config.smtpPort} voor ${config.mailDomains.join(", ")}`));
  return server;
}
