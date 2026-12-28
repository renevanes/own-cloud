/**
 * Bewaker: telt elk uur de draaiende servers per klantproject. Meer dan de bundel (+1 reserve voor
 * zelfherstel en verhuizen) → melding aan beheerder en klant (hooguit één keer per dag).
 * Alleen met BROKER_ENFORCE=1 worden de nieuwste extra servers uitgezet.
 */
import { type OrderRow, orderState, event, getCustomer } from "./db.js";
import { type Ctx, bundleOf } from "./context.js";
import { mailKlant, trySend } from "./mail.js";
import { type ProjectServer, alleServers, projectServers, powerOffServer } from "./ops.js";
import { todayNl } from "./dag.js";

export interface GuardFinding { orderId: string; domain: string; running: number; allowed: number; poweredOff: string[] }

export async function runGuard(ctx: Ctx): Promise<GuardFinding[]> {
  const orders = ctx.db.prepare("SELECT * FROM orders WHERE status IN ('ready','payment_problem','provisioning')").all() as OrderRow[];
  const findings: GuardFinding[] = [];
  if (!orders.length) return findings;
  const draait = (s: ProjectServer) => s.state === "running" || s.state === "starting";
  const { per, fouten } = await alleServers(ctx);
  for (const fout of fouten) event(ctx.db, null, "guard-error", fout);
  for (const o of orders) {
    const st = orderState(o);
    const b = bundleOf(ctx, o.bundle);
    if ((!st.projectId && !st.serverTokenHash) || !b) continue;
    // Alle aanbieders samen (Scaleway-project, en UpCloud/Hetzner via het label van de bestelling).
    const allowed = b.includes.dataServers + b.includes.witnesses + 1;
    if ([...(per.get(st.projectId) ?? []), ...(per.get(o.id) ?? [])].filter(draait).length <= allowed) continue;
    try {
      // Te veel: bij deze klant nog eens precies kijken, want het totaal kan net veranderd zijn.
      const running = (await projectServers(ctx, o)).filter(draait).map((s) => ({ ...s, created: s.created ?? "" }));
      if (running.length <= allowed) continue;
      const f: GuardFinding = { orderId: o.id, domain: o.domain, running: running.length, allowed, poweredOff: [] };
      if (ctx.cfg.enforce) {
        const extra = [...running].sort((a, b2) => b2.created.localeCompare(a.created)).slice(0, running.length - allowed);
        for (const s of extra) {
          await powerOffServer(ctx, s);
          f.poweredOff.push(`${s.provider === "scaleway" ? "" : `${s.provider}:`}${s.zone}/${s.id}`);
        }
      }
      event(ctx.db, o.id, "guard-too-many", f);
      findings.push(f);
      const key = `guard-mail:${todayNl()}`;
      const already = ctx.db.prepare("SELECT 1 FROM events WHERE order_id = ? AND kind = ?").get(o.id, key);
      if (!already) {
        event(ctx.db, o.id, key);
        const cust = getCustomer(ctx.db, o.customer_id)!;
        const what = f.poweredOff.length ? `We hebben ${f.poweredOff.length} van de nieuwste servers uitgezet.` : "Er is niets uitgezet.";
        await trySend(ctx.mail, ctx.cfg.adminEmail, `Te veel servers: ${o.domain}`,
          `Bestelling ${o.id} (${o.domain}) heeft ${f.running} draaiende servers; de bundel staat ${allowed} toe (inclusief 1 reserve).\n${what}`);
        await mailKlant(ctx.mail, cust, "Je cloud gebruikt meer servers dan je bundel",
          `Hallo,\n\nVoor ${o.domain} draaien nu ${f.running} servers, terwijl je bundel er ${allowed} toestaat (inclusief 1 reserve voor herstel en verhuizen). ${what}\n\nKijk in je beheerconsole of er een server is blijven hangen, of neem contact met ons op als je meer nodig hebt.\n\nGroet,\nEigen Cloud Dienst`);
      }
    } catch (e) {
      event(ctx.db, o.id, "guard-error", (e as Error).message);
    }
  }
  return findings;
}
