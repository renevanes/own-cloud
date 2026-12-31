/**
 * Hoe het nu staat op de schermen waar een ander scherm naar verwijst ("Hangt samen met", web/shared/verband.js): je profiel, hoeveel servers er zijn, of je
 * tweede stap aanstaat. Kort, want het staat rechts in een regel. Niet elk scherm heeft zo'n waarde; dan staat er alleen waarom ze samenhangen.
 * Een waarde erbij: een regel in `nuVan`. Wat van de cloud zelf is, ziet alleen de eigenaar.
 */
import { ligtKlaar } from "./opslag/archief/regels.js";
import type { FastifyInstance } from "fastify";
import { requireAuth, uid } from "./auth.js";
import { beleidVan } from "./beleid/index.js";
import { wachtOpJa } from "./bewaartermijn/stand.js";
import { PROFIELEN } from "./cluster/afweging.js";
import { keuzes } from "./cluster/backupkeuzes.js";
import { voorkeur } from "./cluster/profiel.js";
import { runtime } from "./cluster/runtime.js";
import { clusterService } from "./cluster/routes.js";
import { losse } from "./cluster/onderdelen/bewaard.js";
import { buitenstem } from "./zekerheid/meebeslist.js";
import { laatstGelukt } from "./cluster/testuitslag.js";
import { db } from "./db.js";
import { nogTeDoen } from "./doen.js";
import { mailOutOpen } from "./mail/slot.js";
import { laatste } from "./mailklaar/nakijken.js";
import { alleGroepen, gast } from "./groepen/index.js";
import { keuzesNu } from "./inrichten/index.js";
import { heeftTweedeStap } from "./security/eisen.js";
import { countUsers, OWNER_ID } from "./users.js";
import { ECHTE_GAST } from "./verbonden/schaduw.js";
import { plekkenVan } from "./zekerheid/routes.js";
import { telefoonKopieen } from "./zekerheid/kopiestand.js";
import { thuisStand } from "./zekerheid/thuiskopie.js";
import { kastjes } from "./kastjes/leden.js";
import { uitslagenVan } from "./zelfcontrole/index.js";

const DAG = 864e5;
const tel = (sql: string) => db.prepare(sql).pluck().get() as number;

function plekken(svc: NonNullable<ReturnType<typeof clusterService>>) {
  const p = plekkenVan(svc), servers = p.filter((x) => x.soort !== "kopie").length, kopieen = p.length - servers;
  const s = servers === 1 ? "1 server" : `${servers} servers`;
  const alles = !kopieen ? s : servers === 1 ? (kopieen === 1 ? "1 server, 1 back-up" : `1 server, ${kopieen} back-ups`) : kopieen === 1 ? `${servers} servers, 1 back-up` : `${servers} servers, ${kopieen} back-ups`;
  return { servers: s, alles, clouds: new Set(p.map((x) => x.cloud).filter(Boolean)).size };
}
const blijft = (dagen: number) => (dagen ? `Alles van ${dagen} dagen, daarna minder` : "Alles blijft");
function getest(op: number | null, nu = Date.now()) {
  const dagen = op === null ? null : Math.floor((nu - op) / DAG);
  return dagen === null ? "Nog niet gelukt" : dagen < 1 ? "Gelukt, vandaag nog" : dagen === 1 ? "Gelukt, gisteren" : `Gelukt, ${dagen} dagen geleden`;
}

export function nuVan(me: number): Record<string, string> {
  const uit: Record<string, string> = { beveiliging: heeftTweedeStap(me) ? "Tweede stap aan" : "Tweede stap uit" };
  // Wat ook bij Werkomgeving staat komt daarvandaan, dan zeggen ze altijd hetzelfde.
  for (const k of keuzesNu(me)) if (["thema", "gebruik"].includes(k.id) && k.nu) uit[k.id] = k.nu;
  const archief = db.prepare("SELECT COUNT(*) FROM opslag_vast v JOIN files f ON f.id = v.file_id WHERE v.user_id = ? AND v.wijze IN ('archief', 'diep') AND f.deleted_at IS NULL").pluck().get(me) as number;
  uit.archief = ligtKlaar(me) ? "Er ligt een voorstel klaar" : !archief ? "Leeg" : archief === 1 ? "1 map of bestand" : `${archief} mappen en bestanden`;
  const klaar = wachtOpJa(me); if (klaar) uit.bewaartermijnen = klaar === 1 ? "1 lijst om te bekijken" : `${klaar} lijsten om te bekijken`;
  const open = nogTeDoen(me); uit.doen = open === 0 ? "Niets open" : open === 1 ? "1 punt open" : `${open} punten open`;
  const zelf = uitslagenVan(me).map((u) => u.delen.filter((d) => d.stand === "mis").length), mis = zelf.reduce((n, m) => n + m, 0); if (zelf.length) uit.zelfcontrole = mis === 0 ? "Alles werkt" : mis === 1 ? "1 ding niet goed" : `${mis} dingen niet goed`;
  if (me !== OWNER_ID) return uit;
  const regels = Object.keys(beleidVan("cloud")).length, mensen = countUsers(), gasten = tel(`SELECT COUNT(*) FROM gasten WHERE ${ECHTE_GAST}`), groepen = alleGroepen().length, svc = clusterService();
  uit.afspraken = regels === 0 ? "Nog geen regels" : regels === 1 ? "1 regel" : `${regels} regels`;
  const apart = tel("SELECT (SELECT COUNT(*) FROM rollen) + (SELECT COUNT(*) FROM rechten)"); uit.rechten = apart ? "Aangepast" : "Voor iedereen gelijk";
  uit.gebruikers = mensen === 1 ? "Alleen jij" : `${mensen} mensen`;
  if (groepen) uit.groepen = groepen === 1 ? "1 groep" : `${groepen} groepen`;
  if (gasten) uit.gasten = gasten === 1 ? "1 gast" : `${gasten} gasten`;
  const nagekeken = laatste(), teDoen = nagekeken?.punten.filter((p) => p.stand === "mis").length; uit.mailklaar = !nagekeken ? "Nog niet nagekeken" : teDoen ? (teDoen === 1 ? "1 punt te doen" : `${teDoen} punten te doen`) : "Alles klaar";
  uit.mail = mailOutOpen() ? "Mail naar buiten aan" : "Mail naar buiten dicht";
  if (!svc?.db || !runtime.enabled) return uit;
  const v = voorkeur(svc);
  uit.profiel = Object.values(svc.cfg.providers).some((x) => x.api) ? "Via je aanbieder" : PROFIELEN.find((x) => x.id === v?.profiel)?.naam ?? "Nog niet gekozen";
  const p = plekken(svc), thuis = thuisStand();
  uit.zekerheid = p.alles; uit.nodes = p.servers; const nas = thuis.aan && !thuis.verlopen, mobiel = telefoonKopieen().length > 0, opKastje = kastjes().some((k) => k.rol === "kopie"); const erZijn = kastjes(); uit.kastjes = !erZijn.length ? "Nog geen kastje" : erZijn.some((k) => !k.rol) ? "Een kastje heeft nog geen taak" : erZijn.length === 1 ? "1 kastje" : `${erZijn.length} kastjes`; uit.thuiskopie = opKastje ? "Op je kastje thuis" : nas && mobiel ? "Op je NAS en je telefoon" : nas ? "Op je NAS" : mobiel ? "Op je telefoon" : "Staat uit"; uit.backuptests = getest(laatstGelukt(svc.db)); uit.backups = blijft(keuzes(svc).standaard.alles);
  const mee = buitenstem(svc), derde = svc.nodes("status = 'ready' AND kind = 'witness'").length; uit.meebeslissen = mee?.wie === "opslag" ? (mee.stemt ? "Je opslag beslist mee" : "Je opslag beslist nu niet mee") : mee ? (mee.stemt ? "Je telefoon beslist mee" : "Je telefoon is niet bereikbaar") : derde ? "Een scheidsrechter beslist mee" : "Niemand";
  if (svc.cfg.kastje) uit.kastje = svc.cfg.stores.length ? "Back-up op een schijf" : "Nog geen back-up";
  const los = losse(svc); if (los !== null) uit.onderdelen = los === 0 ? "Alles in gebruik" : los === 1 ? "1 ding misschien onnodig" : `${los} dingen misschien onnodig`;
  if (p.clouds) uit.clouds = p.clouds === 1 ? "1 in gebruik" : `${p.clouds} in gebruik`;
  return uit;
}

export function verbandRoutes(app: FastifyInstance) {
  app.get("/api/verband", { preHandler: requireAuth }, async (req, reply) => {
    if (gast(uid(req))) return reply.code(403).send({ error: "Dit is voor de mensen van deze cloud" });
    return { schermen: Object.entries(nuVan(uid(req))).map(([sec, nu]) => ({ sec, nu })) };
  });
}
