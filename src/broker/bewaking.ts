/**
 * Automatische berichten over clouds: ongezond langer dan cfg.health.unhealthyMs, of (na minstens één melding) langer dan cfg.health.silentMs
 * niets gehoord terwijl de cloud klaar is → bericht aan die klant en een vlag in het beheer. Weer gezond (of niet meer actief) → bericht beëindigen.
 *
 * Stilte telt pas vanaf dat de Dienst zelf zonder onderbreking luisterde. En zwijgt meer dan de helft van alle clouds tegelijk, dan ligt het
 * bijna altijd aan de Dienst zelf (adres, certificaat, firewall): dan hoort de aanbieder het, en krijgen klanten geen onterecht bericht.
 */
import { isBeheerd } from "./beheerd/kern.js";
import type { Ctx } from "./context.js";
import { event, getOrder, getSetting, setSetting } from "./db.js";
import { type HealthRow, when } from "./gezondrij.js";
import { createAnnouncement, endAnnouncement } from "./mededeling.js";
import { stuurPost, voorBeheer } from "./post.js";

const MIN = 60_000;
/** Zo lang mag er tussen twee ronden zitten; langer, en de Dienst heeft even niet geluisterd. */
const GAT = 15 * MIN;
/** Sinds wanneer de Dienst zonder onderbreking luistert. 0: dat weten we nog niet. */
function luistertSinds(ctx: Ctx, nu: number) {
  const was = getSetting<{ sinds: number; laatst: number }>(ctx.db, "luistert"), sinds = !was ? 0 : nu - was.laatst > GAT ? nu : was.sinds;
  if (!was || sinds !== was.sinds || nu - was.laatst >= MIN) setSetting(ctx.db, "luistert", { sinds, laatst: nu });
  return sinds;
}

type Rij = HealthRow & { order_status: string; domain: string };
function bericht(ctx: Ctx, r: Rij, reden: "unhealthy" | "silent") {
  const wat = JSON.parse(r.problems) as string[];
  return reden === "unhealthy"
    ? { title: "Je cloud heeft een probleem", body: `Sinds ${when(r.unhealthy_since!)} werkt je cloud (${r.domain}) niet helemaal zoals het hoort. We zijn op de hoogte en kijken ernaar. Je gegevens zijn veilig.${wat.length ? `\n\nWat we zien: ${wat.join("; ")}` : ""}` }
    : { title: "We horen niets van je cloud", body: isBeheerd(getOrder(ctx.db, r.order_id)!)
      ? `Je cloud (${r.domain}) heeft zich sinds ${when(r.reported_at)} niet meer gemeld. Wij beheren hem voor je en zoeken uit wat er is. Je hoeft nu niets te doen.`
      : `Je cloud (${r.domain}) heeft zich sinds ${when(r.reported_at)} niet meer gemeld. Misschien staan je servers uit of is er een storing. Open de app om te kijken; we kijken ook mee.` };
}

export async function checkHealth(ctx: Ctx, onlyOrder?: string) {
  const nu = Date.now(), { unhealthyMs, silentMs } = ctx.cfg.health, sinds = luistertSinds(ctx, nu);
  const sql = "SELECT h.*, o.status AS order_status, o.domain AS domain FROM health h JOIN orders o ON o.id = h.order_id";
  const rijen = (onlyOrder ? ctx.db.prepare(`${sql} WHERE h.order_id = ?`).all(onlyOrder) : ctx.db.prepare(sql).all()) as Rij[];
  const stil = (r: Rij) => r.order_status === "ready" && nu - Math.max(r.reported_at, sinds) >= silentMs;
  const klaar = rijen.filter((r) => r.order_status === "ready").length, zwijgt = rijen.filter(stil).length, zelf = zwijgt >= 5 && zwijgt * 2 > klaar;
  // Alles in één keer: zo hoort de laatste klant het even snel als de eerste, hoe traag de mailserver ook is.
  ctx.db.transaction(() => {
    for (const r of rijen) {
      const reden = ["ready", "payment_problem"].includes(r.order_status) && !r.healthy && r.unhealthy_since && nu - r.unhealthy_since >= unhealthyMs ? "unhealthy" : stil(r) ? "silent" : null;
      if (reden && !r.flagged_at) {
        if (reden === "silent" && zelf) continue;
        const a = createAnnouncement(ctx, null, { ...bericht(ctx, r, reden), severity: "storing", orderIds: [r.order_id] }, true);
        ctx.db.prepare("UPDATE health SET flagged_at = ?, flag_reason = ?, announcement_id = ? WHERE order_id = ?").run(nu, reden, a.id, r.order_id);
        event(ctx.db, r.order_id, "health-flagged", { reason: reden, announcement: a.id });
        const wat = reden === "unhealthy" ? `ongezond sinds ${when(r.unhealthy_since!)}` : `laatste melding ${when(r.reported_at)}`;
        voorBeheer(ctx, "storing", `${reden === "unhealthy" ? "Ongezonde cloud" : "Cloud meldt zich niet"}: ${r.domain}`,
          `Bestelling ${r.order_id} (${r.domain}): ${wat}. De klant ziet een automatisch bericht. Zie ${ctx.cfg.publicUrl}/beheer/#/klant/${r.order_id}`, `${r.domain}: ${wat}`);
      } else if (!reden && r.flagged_at) {
        if (r.announcement_id) endAnnouncement(ctx, r.announcement_id);
        ctx.db.prepare("UPDATE health SET flagged_at = NULL, flag_reason = NULL, announcement_id = NULL WHERE order_id = ?").run(r.order_id);
        event(ctx.db, r.order_id, "health-unflagged", { was: r.flag_reason });
      }
    }
  })();
  if (zelf && nu - (getSetting<number>(ctx.db, "stil_gemeld") ?? 0) > 24 * 60 * MIN) {
    setSetting(ctx.db, "stil_gemeld", nu);
    voorBeheer(ctx, "dienst", "Bijna geen enkele cloud meldt zich",
      `Van ${zwijgt} van de ${klaar} clouds horen we niets meer. Dat ligt meestal aan je Dienst zelf: kijk of ${ctx.cfg.publicUrl} vanaf je telefoon opent. Klanten krijgen hier geen bericht over. Is er een storing bij een aanbieder, zet dan zelf een bericht klaar in het beheer, bij Berichten.`, `${zwijgt} van de ${klaar} clouds melden zich niet`);
  }
  // Een cloud die zich meldt, hoeft niet op de mailserver te wachten.
  if (onlyOrder) ctx.track(stuurPost(ctx)); else await stuurPost(ctx);
}
