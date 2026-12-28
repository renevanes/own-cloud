/** Je cloud starten of wekken, en wat er vlak daarvoor bij hoort: het herstelblad en een cloud bij een kluis die er alleen voor een Dienst was. */
import { probeCluster, readManifest, saveAdminCopy } from "../../cluster/admin.js";
import { herstelblad } from "../herstelblad.js";
import { checklist } from "../koppelen.js";
import { bewaarLogin, cloudConfig, type CloudInput } from "../nieuwekluis.js";
import { bezig, stand, startLaunch } from "../starten.js";
import type { AdminConfig } from "../vault.js";
import type { Kluis, Routes } from "./basis.js";

export function startRoutes(s: Routes, k: Kluis) {
  s.get("/api/herstelblad", async () => ({ html: herstelblad(k.cfg()) }));

  // Er is al een kluis, maar nog zonder cloud: die van een Dienst, of van een klant die zijn adres kiest (`bij: "aanbieder"`).
  s.post<{ Body: CloudInput & { bij?: string } }>("/api/setup/cloud", async (req, reply) => {
    const c = k.cfg();
    if (!c.console.alleenDienst) return reply.code(409).send({ error: "Je hebt al een eigen cloud" });
    let n: AdminConfig;
    try { n = cloudConfig(req.body ?? ({} as CloudInput)); } catch (e) { return reply.code(400).send({ error: (e as Error).message }); }
    Object.assign(c, { cluster: n.cluster, domain: n.domain, appEnv: n.appEnv });
    Object.assign(c.console, { appPasswordHash: n.console.appPasswordHash, alertEmail: n.console.alertEmail || (c.console.alertEmail?.endsWith(`@${n.domain}`) ? "" : c.console.alertEmail), domainMode: n.console.domainMode, step: req.body.bij === "aanbieder" ? "klant" : c.console.keyConfirmed || c.console.keyCheckLater ? "regelen" : "sleutel" });
    delete c.console.alleenDienst;
    bewaarLogin(c, req.body);
    k.save();
    return { ok: true, step: c.console.step };
  });

  s.get("/api/launch", async () => stand());
  s.post("/api/launch", async (_req, reply) => {
    const c = k.cfg(), missing = checklist(c).filter((x) => x.required && !x.ok);
    if (missing.length) return reply.code(400).send({ error: `Nog niet klaar: ${missing.map((m) => m.label.toLowerCase()).join(", ")}` });
    if (bezig()) return reply.code(409).send({ error: "Er wordt al gestart" });
    // De app kan tijdens het aanmaken van de server zijn gesloten. Dan draait je cloud al, of hij komt er zo aan: zet er geen tweede naast.
    if (c.console.startPoging) {
      const m = await readManifest(c).catch(() => null);
      if (m && m.state !== "asleep" && (await probeCluster(c, m)).length) { Object.assign(c.console, { done: true, step: "klaar" }); delete c.console.startPoging; k.save(); return { ok: true }; }
      if (Date.now() - c.console.startPoging < 15 * 60_000) return reply.code(409).send({ error: "Je cloud wordt al gestart. Dat duurt een paar minuten." });
    }
    c.appEnv.SMTP_RELAY = "";
    await saveAdminCopy(c);
    return startLaunch(k, c, c.policy.placement.find((p) => p.kind !== "witness")!, 0);
  });

  s.post("/api/wake", async (_req, reply) => {
    const c = k.cfg(), m = await readManifest(c);
    if (m && m.state !== "asleep" && (await probeCluster(c, m)).length) return reply.code(409).send({ error: "Je cloud is al wakker" });
    if (bezig()) return reply.code(409).send({ error: "Er wordt al gestart" });
    const t = m?.topology?.find((x) => x.kind === "data");
    const first = t ? { provider: t.provider, region: t.region, size: t.size } : c.policy.placement.find((p) => p.kind !== "witness")!;
    return startLaunch(k, c, first, (m?.term ?? 0) + 1, c.console.opslagNieuw ? { settings: {} } : undefined);
  });
}
