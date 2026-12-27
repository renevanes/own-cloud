/** Wat de onderdelen van Werk (klanten, uren, ritten) delen: instellingen per persoon en de controle vooraf. */
import type { FastifyInstance } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { runtime } from "../cluster/runtime.js";
import { getSetting, setSetting, db } from "../db.js";
import { registreerOnderdeel, requireOnderdeel } from "../gebruik/index.js";
import { openOmgeving } from "../omgevingen/index.js";
import { inZaak } from "../omgevingen/zaken.js";
import { registreerVertrek } from "../vertrek/index.js";

export const WERK_FEATURE = "werk-v1";
export const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
export const blocked = () => runtime.featuresBlocked()
  ?? (runtime.featureMissing(WERK_FEATURE) ? "Je servers worden nog bijgewerkt. Klanten en uren kunnen zodra alle dataservers de nieuwste versie draaien." : null);

registreerOnderdeel({ id: "werk", naam: "Werk", icoon: "bedrijf", uitleg: "Je klanten, uren, ritten en facturen bij elkaar.", voor: ["zelfstandige", "bedrijf"],
  kan: ["Uren en ritten per klant, met een stopwatch", "Offertes en facturen maken", "Alle mail en afspraken van een klant bij elkaar"],
  gegevens: "Alles blijft in je eigen cloud. Een boekhoudpakket krijgt pas iets als jij het koppelt.",
});
registreerVertrek({ id: "werk", naam: "Klanten en uren", tabellen: ["klanten", "klant_projecten", "klant_contact", "klant_koppelingen", "uren", "ritten", "uren_soort", "klant_afspraken", "uren_dekking", "urenbriefjes"],
  // Schreven ze allebei uren bij dezelfde afspraak, dan blijven beide regels staan; alleen de verwijzing gaat eraf.
  overdragen: (van, naar) => { db.prepare("UPDATE uren SET bron = NULL WHERE user_id = ? AND bron IN (SELECT bron FROM uren WHERE user_id = ?)").run(van, naar); } });
registreerVertrek({ id: "werk-eigen", naam: "Stopwatch en instellingen van Werk", eigen: true, tabellen: ["uren_klok", "uren_overslaan"], wissen: (wie) => { db.prepare("DELETE FROM settings WHERE key = ?").run(`werk:${wie}`); } });

/** Iedereen heeft alleen zijn eigen klanten en uren. */
export function werkSetup(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", requireOnderdeel("werk"));
  app.addHook("preHandler", async (req, reply) => {
    const why = ["GET", "HEAD"].includes(req.method) ? null : blocked();
    if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
  });
  // Vanaf hier weet alles wat dit verzoek doet, welk bedrijf er open staat.
  app.addHook("preHandler", (req, _reply, klaar) => { const me = uid(req); inZaak(me, openOmgeving(req, me), klaar); });
}

/** Uren die nog op een factuur kunnen: niet al gedaan, en niet inbegrepen in een vaste afspraak (src/werk/afspraken.ts). */
export const OPEN_UREN = "declarabel = 1 AND gefactureerd IS NULL AND NOT EXISTS (SELECT 1 FROM uren_dekking d WHERE d.uren_id = uren.id)";

/** reis: hoeveel procent van je tarief reistijd kost. tarief en km in centen; jaardoel in uren; afronden in minuten. */
export interface WerkKeuzes { tarief: number; km: number; jaardoel: number; afronden: number; reis: number }
/** 1.225 uur is het urencriterium, 25 cent per kilometer het onbelaste bedrag voor 2026 en 2027 (Belastingdienst). */
export const STANDAARD: WerkKeuzes = { tarief: 0, km: 25, jaardoel: 1225, afronden: 5, reis: 100 };
export const keuzesVan = (me: number): WerkKeuzes => { try { return { ...STANDAARD, ...JSON.parse(getSetting(`werk:${me}`) ?? "{}") }; } catch { return STANDAARD; } };
export const zetKeuzes = (me: number, k: Partial<WerkKeuzes>) => { setSetting(`werk:${me}`, JSON.stringify({ ...keuzesVan(me), ...k })); return keuzesVan(me); };

/** Eén cel voor een spreadsheet. Een tekst die op een formule lijkt, wordt daar nooit uitgevoerd. */
export const csvCel = (v: string | number) => { const s = typeof v === "number" ? String(v).replace(".", ",") : /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
/** Met puntkomma's en een BOM: zo opent Excel in Nederland het goed. */
export const csv = (rijen: (string | number)[][]) => "\ufeff" + rijen.map((r) => r.map(csvCel).join(";")).join("\r\n") + "\r\n";
