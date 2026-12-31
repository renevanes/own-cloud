import { virusRoutes } from "./virus/routes.js";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import cookie from "@fastify/cookie";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import "./db.js";
import { vasteRondes } from "./rondes.js";
import { mijRoutes } from "./mij.js";
import { requireAuth, requireOwner, tokenFrom, tokenUser } from "./auth.js";
import { mailRoutes } from "./mail/routes.js";
import { calendarRoutes } from "./calendar/routes.js";
import { photoRoutes } from "./photos/routes.js";
import { albumLinkRoutes } from "./photos/albumlink.js";
import { runtime } from "./cluster/runtime.js";
import { doorgestuurdVoor, installBezoeker, proxyTo } from "./cluster/proxy.js";
import { isNotLeader } from "./cluster/fence.js";
import { BACKUP_ROUTE } from "./cluster/admin.js";
import { clusterRoutes } from "./cluster/routes.js";
import { settingsRoutes } from "./settingsRoutes.js";
import { importRoutes } from "./import/routes.js";
import { timeMachineRoutes } from "./cluster/timemachine.js";
import { gmailRoutes } from "./gmail/routes.js";
import { kopieRoutes } from "./mail/kopieRoutes.js";
import { mailStartRoutes } from "./mail/start.js";
import { doenRoutes } from "./doen.js";
import { overzettenRoutes } from "./overzetten.js";
import { appDistRoutes } from "./appDist.js";
import { usersRoutes } from "./usersRoutes.js";
import { kostenRoutes } from "./kosten.js";
import { beleidRoutes } from "./beleid/index.js";
import { domeinRoutes } from "./domeinen/routes.js"; import { mailprogrammas } from "./mailprogramma/index.js";
import { mailKlaar } from "./mailklaar/routes.js";
import { vertrekRoutes } from "./vertrek/overdracht.js";
import { eigenaarRoutes } from "./eigenaar/index.js";
import { gebruikscijferRoutes } from "./cijfers/index.js";
import { groepRoutes } from "./groepen/routes.js";
import { gebruikRoutes } from "./gebruik/index.js";
import { uitbreidingRoutes } from "./gebruik/uitbreidingen.js";
import { toegangRoutes } from "./rollen/toegang.js";
import { installRechtgrens, rechtRoutes } from "./rechten/index.js";
import { meekijkRoutes } from "./meekijken/index.js";
import { installCloudlog } from "./rollen/logboek.js";
import { achtergrondRoutes } from "./achtergrond.js";
import { bewakingRoutes, installBewaking } from "./bewaking.js";
import { installApiSchemas, ownerOnly } from "./apiContract.js";
import { installOperations } from "./operations.js";
import { accountSecurityRoutes } from "./security/account.js";
import { touchIcon } from "./security/appleProfile.js";
import { passkeyRoutes } from "./security/passkeys.js";
import { telefoonRoutes } from "./security/telefoon.js";
import { pushRoutes } from "./push.js";
import { meldingRoutes } from "./meldingen/routes.js";
import { standRoutes } from "./stand.js";
import { lijnRoutes } from "./lijn/index.js";
import { indelingRoutes } from "./indeling.js";
import { bedrijfInrichtRoutes } from "./bedrijfinrichten.js";
import { noodhulpRoutes } from "./noodhulp/index.js"; import { techniekRoutes } from "./techniek/index.js"; import { ineensRoutes } from "./ineens/index.js";
import { GITHUB_ROUTE, onderhoudRoutes } from "./onderhoud/index.js";
import { foutenRoutes } from "./fouten.js";
import { bewaarProbleem, installProblemen, probleemRoutes, verzoek } from "./problemen.js";
import { installBlokkade } from "./security/blokkade.js";
import { veiligheidRoutes } from "./security/veiligheid.js";
import { eisenRoutes } from "./security/eisen.js";
import { gastenBeheer } from "./gasten/index.js";
import { outboxRoutes } from "./mail/outbox.js";
import { gemakRoutes } from "./mail/gemak.js";
import { GEDRAGEN } from "./gedragen.js";
import { postvakRoutes } from "./postvakken/routes.js";
import { postTeamRoutes } from "./postvakken/team.js";
import { adressenRoutes } from "./mail/adressen.js";
import { bijlageRoutes } from "./mail/bijlagen.js";
import { deellinkRoutes } from "./deellinks.js";
import { koppelingRoutes } from "./koppelingen/routes.js";
import { terugRoute } from "./koppelingen/aanmelden.js";
import { gdriveRoutes } from "./gdrive/routes.js"; import { eldersRoutes } from "./gdrive/eldersRoutes.js"; import { bedrijfOverRoutes } from "./bedrijfover/routes.js";
import { bijhoudenRoutes } from "./bijhouden/routes.js"; import { telefoonAgendaRoutes } from "./bijhouden/telefoon.js";
import { apiRoutes } from "./platform/api.js";
import { appRoutes } from "./apps/routes.js";
import { seintjeRoutes, sleutelRoutes } from "./platform/routes.js";
import { automatischRoutes } from "./automatisch/routes.js";
import { vindSleutel } from "./platform/sleutels.js";
import { gewoonRoutes } from "./mail/gewoon.js";
import { regelRoutes } from "./mail/regels.js";
import { labelRoutes } from "./mail/labels.js";
import { wegwerpRoutes } from "./mail/wegwerp.js";
import { nieuwsbriefRoutes } from "./mail/nieuwsbrieven.js";
import { gastenRoutes } from "./calendar/gasten.js";
import { volgenRoutes } from "./calendar/volgen.js";
import { reeksRoutes } from "./calendar/reeks.js";
import { boekenRoutes } from "./calendar/boeken.js";
import { samenRoutes } from "./calendar/samen.js";
import { teamRoutes } from "./team/index.js";
import { onkostenRoutes } from "./onkosten/index.js";
import { bewaartermijnRoutes } from "./bewaartermijn/index.js";
import { roosterRoutes } from "./rooster/index.js";
import { apparaatRoutes } from "./apparaten/index.js";
import { ticketRoutes } from "./tickets/index.js";
import { verenigingRoutes } from "./vereniging/index.js";
import { ticketPaginas } from "./tickets/paginas.js";
import { vragenlijstRoutes } from "./vragenlijsten/index.js";
import "./cluster/onderdelen/zoek.js";
import { papierRoutes } from "./papieren/index.js";
import { setsRoutes } from "./sets/index.js";
import { inrichtenRoutes } from "./inrichten/index.js";
import { bedrijfRoutes } from "./inloggen/bedrijf.js";
import { programmaRoutes } from "./inloggen/programmas.js";
import { sjabloonRoutes } from "./mail/sjablonen.js";
import { snoozeRoutes } from "./mail/snooze.js";
import { inviteRoutes } from "./mail/invites.js";
import { sharingRoutes } from "./sharing.js";
import { filterRoutes } from "./mail/filter.js";
import { spamRoutes } from "./mail/spam/routes.js";
import { contactRoutes, davRoutes } from "./dav.js"; import { meldadresRoute } from "./meldadres.js";
import { nabestaandenRoutes } from "./nabestaanden/index.js";
import { nabestaandenPaginas } from "./nabestaanden/paginas.js";
import { adresboekRoutes } from "./contacten/boeken.js";
import { dubbelRoutes } from "./contacten/dubbel.js";
import { contactFotoRoutes } from "./contacten/foto.js";
import { contactLijstRoutes } from "./contacten/lijst.js";
import { telefoonContactRoutes } from "./contacten/telefoon.js";
import { exportRoutes } from "./export.js";
import { photoToolRoutes } from "./photos/tools.js";
import { faceRoutes } from "./photos/faces/index.js";
import { inhoudRoutes } from "./photos/inhoud/index.js";
import { betekenisRoutes } from "./betekenis/index.js";
import { resourceRoutes } from "./resourceRoutes.js";
import { opslagRoutes } from "./opslag/index.js";
import { installAfronden } from "./afronden.js";
import "./druktijd.js";
import "./cluster/eigenregels.js";
import "./drukmelding.js";
import { capabilityRoutes } from "./capabilities.js";
import { bestandenRoutes } from "./bestanden/routes.js";
import { taalSchermen } from "./taal/index.js";
import { taalBerichten } from "./taal/berichten.js";
import { webSchilRoutes } from "./webschil.js";
import { huisstijlOpenbaar, huisstijlRoutes } from "./huisstijl/index.js";
import { stijlRoutes } from "./stijlen/index.js";
import { ondertekeningRoutes } from "./ondertekening/index.js";
import { machtigRoutes } from "./machtigen/index.js";
import { zoekRoutes } from "./zoeken.js";
import { assistentRoutes } from "./assistent/index.js";
import { bewerkenRoutes } from "./bestanden/bewerken.js";
import { plaatjesRoutes } from "./bestanden/plaatjes.js";
import { backupsRoutes } from "./backups/routes.js";
import { verbandRoutes } from "./verband.js"; import { watNieuwRoutes } from "./watnieuw/index.js"; import { zekerheidRoutes } from "./zekerheid/routes.js"; import { complianceRoutes } from "./compliance/index.js"; import { privacyPagina } from "./compliance/pagina.js"; import { veiligwerkenRoutes } from "./compliance/samen.js"; import { versleutelingRoutes } from "./zekerheid/versleuteling.js"; import { backuptestRoutes } from "./zekerheid/backuptests.js"; import { centraallogRoutes } from "./centraallog/routes.js";
import { telefoonkopieRoutes } from "./zekerheid/telefoonkopie.js";
import { kastjeRoutes } from "./kastje/routes.js";
import { thuisDavRoutes, thuiskopieRoutes } from "./zekerheid/thuiskopie.js"; import { kastjesRoutes, kentKastje, thuiskastjeRoutes } from "./kastjes/routes.js";
import { bestandenDavRoutes } from "./bestanden/dav.js"; import { computerDavRoutes } from "./computers/routes.js"; import { computerRoutes } from "./computers/scherm.js";
import { delenRoutes, linkRoutes } from "./bestanden/delen.js";
import { gezienRoutes } from "./bestanden/gezien.js";
import { ontvangPaginas, ontvangRoutes } from "./bestanden/ontvangen.js";
import { scanRoutes } from "./bestanden/scannen.js";
import { persoonlijkRondes, persoonlijkRoutes } from "./persoonlijk/index.js";
import { webtaakRondes, webtaakRoutes } from "./webtaken/index.js";
import { geheimlinkRoutes } from "./geheimlink/index.js";
import { kluisRoutes } from "./kluis/routes.js";
import { appbackupRoutes } from "./appbackups/routes.js";
import { notitieRoutes, takenRoutes } from "./taken/routes.js";
import { luisteren } from "./luisteren/index.js";
import { gezinRoutes } from "./gezin/index.js";
import { installKindgrens } from "./gezin/kinderen.js";
import { klantRoutes } from "./werk/klanten.js";
import { inleesRoutes } from "./werk/inlezen.js";
import { urenRoutes } from "./werk/uren.js";
import { factuurRoutes } from "./facturen/index.js";
import { oudRoutes } from "./facturen/oud.js";
import { herhaalRoutes } from "./facturen/herhalen.js";
import { abonnementRoutes } from "./inkoop/abonnementen.js";
import { afsprakenRoutes } from "./werk/afspraken.js";
import { briefjeRoutes } from "./werk/briefje.js";
import { aanleverRoutes } from "./geld/aanleveren.js";
import { offerteRoutes } from "./offertes/index.js";
import { geldRoutes } from "./geld/index.js";
import { betaallinkRoutes } from "./geld/betaallink.js";
import { klantpaginaRoutes } from "./klantpagina/index.js";
import { klantpaginaPaginas } from "./klantpagina/pagina.js";
import { bestelRoutes } from "./bestellen/index.js";
import { tekenRoutes } from "./tekenen/index.js";
import { jaarRoutes } from "./geld/jaar.js";
import { inkoopRoutes } from "./inkoop/index.js";
import { websiteRoutes } from "./inkoop/websites.js";
import { omgevingRoutes } from "./omgevingen/routes.js";
import { weekRoutes } from "./werk/week.js";
import { boekhoudRoutes } from "./boekhouden/index.js";
import { overzetRoutes } from "./inkoop/overzetten.js";
import { verversEigenaar } from "./users.js";
import { notitieHerhaalRoutes } from "./taken/herhaal.js";
import { notitieVersieRoutes } from "./taken/versies.js";
import { samenTypenRoutes } from "./samen/index.js";
import { chatRoutes } from "./chat/index.js"; import { wikiRoutes } from "./wiki/index.js";
import { versieRoutes } from "./bestanden/versieRoutes.js";
import { kennisPaginas, ocmRoutes } from "./verbonden/buiten.js";
import { fotosUit } from "./verbonden/fotos.js";
import { mappenDav } from "./verbonden/mappen.js";
import { kentSleutel } from "./verbonden/slot.js";
import { verbondenRoutes } from "./verbonden/routes.js";
import { urenSamenRoutes } from "./werk/samenRoutes.js";
import { authRoutes } from "./inloggen/routes.js";
import { rewriteUrl } from "./weg.js";
import { luieSchemas } from "./schemas.js";
import { toestelRoutes } from "./toestellen/routes.js";
import { zelfcontroleRoutes } from "./zelfcontrole/index.js";
import { inbraakRoutes } from "./nainbraak/index.js";

const here = path.dirname(fileURLToPath(import.meta.url));

/** Zelfde regel als in de app (android/app Assets.java, KLUIS_CSP). */
const KLUIS_CSP = "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src blob:; font-src 'self' data:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
/** Een vraag aan de assistent, of van Outlook naar de instellingen, wijzigt niets: er valt dus niets te bevestigen of op te slaan. Samen typen zegt zelf wanneer iets veilig staat, en van dat je in Chat typt wordt niets bewaard. */
const ALLEEN_LEZEN = /^\/(?:api\/(?:assistent\/(?:vraag|antwoord|spraak)|samen\/[^?]*|chat\/\d+\/typt)|autodiscover\/autodiscover\.xml|scheids\/lijn)(?:\?|$)/i;

export async function buildApp() {
  const app = Fastify({ rewriteUrl, logger: process.env.NODE_ENV === "production", bodyLimit: 60 * 1024 * 1024, trustProxy: ["loopback", "linklocal", "uniquelocal"],
    schemaController: luieSchemas(process.env.SCHEMAS_METEEN === "1"), ajv: { customOptions: { removeAdditional: false } } });
  installApiSchemas(app); installAfronden(app);
  for (const method of ["PROPFIND", "PROPPATCH", "REPORT", "MKCALENDAR", "MKCOL", "LOCK", "UNLOCK", "COPY", "MOVE"]) app.addHttpMethod(method, { hasBody: true });
  await app.register(cookie);
  await app.register(multipart, { limits: { fileSize: 8 * 1024 * 1024 * 1024, files: 50 } });
  installOperations(app); installKindgrens(app); installRechtgrens(app);
  installBewaking(app);
  installCloudlog(app);
  taalBerichten(app); await installProblemen(app);
  await app.register(fastifyStatic, { root: path.resolve(here, "../web"), prefix: "/" });
  huisstijlOpenbaar(app, path.resolve(here, "../web")); stijlRoutes(app);
  // iPhone en iPad zoeken dit icoon als je de webapp op het beginscherm zet (SVG kennen ze daar niet).
  app.get("/apple-touch-icon.png", async (_req, reply) => {
    const png = await touchIcon();
    return png ? reply.type("image/png").header("Cache-Control", "public, max-age=86400").send(png) : reply.code(404).send();
  });
  app.addContentTypeParser("application/octet-stream", { parseAs: "buffer", bodyLimit: 20 * 1024 * 1024 }, (_r, body, done) => done(null, body));

  // Wie de eigenaar is kan op een andere server zijn veranderd (src/eigenaar).
  app.addHook("onRequest", async () => verversEigenaar());
  const eigenaarTimer = setInterval(() => { try { verversEigenaar(); } catch { /* database even dicht */ } }, 5_000);
  eigenaarTimer.unref(); app.addHook("onClose", async () => { clearInterval(eigenaarTimer); });
  installBezoeker(app);
  installBlokkade(app, (req) => tokenUser(tokenFrom(req)) !== null || vindSleutel(tokenFrom(req)) !== null || kentSleutel(req) || kentKastje(req));

  // Cluster: API-verzoeken op een niet-leider gaan door naar de leider.
  app.addHook("onRequest", async (req, reply) => {
    if (!runtime.enabled || doorgestuurdVoor(req)) return;
    const url = req.url;
    if (!(url.startsWith("/api/") || url.startsWith("/ical/") || url.startsWith("/dav/") || url.startsWith("/d/") || url.startsWith("/ocm/")) || url.startsWith("/api/cluster/local")) return;
    const target = runtime.leaderApiUrl();
    if (target) return proxyTo(target, runtime.apiServername, req, reply);
  });
  // Wat een app vraagt (src/apps) mag alleen bij het koppelvlak uitkomen, hoe het adres ook is geschreven.
  app.addHook("onRequest", async (req, reply) => {
    if (req.headers["x-app"] !== undefined && !req.routeOptions.url?.startsWith("/api/v1/")) return reply.code(403).send({ error: "Een app kan hier niet bij" });
  });
  app.addHook("preValidation", async (req, reply) => {
    if (runtime.featuresBlocked() && ((!["GET", "HEAD"].includes(req.method) && /^\/api\/(security|sharing|contacts|import|settings\/password|photos\/\d+\/(tags|ocr)|mail\/(send|outbox|drafts|rules|filter))/.test(req.url)) || ["PUT", "DELETE", "MKCALENDAR"].includes(req.method) && req.url.startsWith("/dav/"))) {
      return reply.code(503).header("Retry-After", "30").send({ error: runtime.featuresBlocked() });
    }
  });
  app.addHook("onRequest", async (req, reply) => {
    if (ownerOnly(req.routeOptions.url ?? req.url.split("?")[0], req.method)) return requireOwner(req, reply);
    if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method) && req.url.startsWith("/api/") && req.routeOptions.url !== BACKUP_ROUTE && req.routeOptions.url !== GITHUB_ROUTE && !/^\/api\/(?:login|invite|toestel|thuiskastje|v1)(?:\/|\?|$)/.test(req.url)) return requireAuth(req, reply);
  });
  // Na alles wat iemand kan tegenhouden: deze twee geven zelf al antwoord.
  webSchilRoutes(app, path.resolve(here, "../web")); taalSchermen(app, path.resolve(here, "../web"), "web");

  app.setErrorHandler((err, req, reply) => {
    if (isNotLeader(err) && runtime.opgevolgd()) return reply.code(503).send({ error: "Je cloud draait nu op een andere plek. Open hem met zijn eigen adres. Deze oude server neemt niets meer aan." });
    if (isNotLeader(err)) return reply.code(503).header("retry-after", "3").send({ error: "Even geduld: het cluster wisselt van leider. Probeer het zo opnieuw." });
    const code = (err as { statusCode?: number }).statusCode ?? 500;
    const kenmerk = code >= 500 ? bewaarProbleem(verzoek(req), code, err) : undefined;
    if (kenmerk) console.error(kenmerk, err);
    return reply.code(code).send({ error: code >= 500 && code !== 507 ? "Er ging iets mis aan onze kant. Probeer het later opnieuw." : (err as Error).message, ...(kenmerk ? { kenmerk } : {}) });
  });

  // Een computer probeert een groot bestand niet vanzelf opnieuw: daar wachten we langer tot de tweede kopie er staat.
  const confirmed = async (url: string) => {
    for (const until = Date.now() + (/^\/(dav\/(files|computer)|ocm\/dav)/.test(url) ? 45_000 : 0); ;) {
      if (await runtime.waitDurable()) return true;
      if (Date.now() >= until || !runtime.isLeader()) return false;
      await new Promise((r) => setTimeout(r, 500));
    }
  };
  app.addHook("onSend", async (req, reply, payload) => {
    // Bevestig alleen metadata én bestanden met een tweede duurzame kopie (node of objectopslag).
    if (runtime.enabled && !req.url.startsWith("/d/") && !ALLEEN_LEZEN.test(req.url) && ["POST", "PUT", "PATCH", "DELETE", "MKCALENDAR", "MKCOL", "COPY", "MOVE", "LOCK", "PROPPATCH"].includes(req.method) && reply.statusCode < 400 && !(await confirmed(req.url))) {
      reply.code(503).header("Retry-After", "3").header("Content-Type", "application/json");
      reply.removeHeader("Content-Length");
      payload = JSON.stringify({ error: "Je wijziging is nog niet veilig bevestigd. Probeer hetzelfde verzoek opnieuw.", uncertain: true, operationId: req.headers["idempotency-key"] ?? req.id });
    }
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "no-referrer");
    reply.header("X-Frame-Options", "SAMEORIGIN");
    // Andere sites kunnen het venster van je cloud niet besturen, en je cloud vraagt nooit om de camera. Microfoon en plek mag alleen de eigen
    // pagina vragen, voor uitbreidingen als Mijn auto; je toestel vraagt het je dan zelf nog.
    reply.header("Cross-Origin-Opener-Policy", "same-origin");
    reply.header("Permissions-Policy", "camera=(), microphone=(self), geolocation=(self), payment=(), usb=(), serial=(), bluetooth=(), browsing-topics=()");
    // Een privécloud hoort niet in zoekmachines; en eenmaal via HTTPS bezocht, altijd via HTTPS.
    reply.header("X-Robots-Tag", "noindex, nofollow");
    if (process.env.NODE_ENV === "production") reply.header("Strict-Transport-Security", "max-age=31536000");
    // De kluis is een eigen pagina met een strengere regel: niets van buiten, en niet in een ander scherm te tonen.
    if (req.url.startsWith("/kluis/")) reply.header("Content-Security-Policy", KLUIS_CSP).header("X-Frame-Options", "DENY").header("Cross-Origin-Opener-Policy", "same-origin").header("Cache-Control", "no-cache");
    // Een bestand van de gebruiker zelf krijgt een strengere regel mee (src/bestanden/routes.ts).
    if (!reply.hasHeader("Content-Security-Policy")) reply.header("Content-Security-Policy", "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; frame-src 'self' blob: data:; media-src 'self' blob: https:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self'");
    if (req.url.startsWith("/api/") || req.url.startsWith("/ical/")) reply.header("Cache-Control", "no-store");
    if (req.url.startsWith("/api/")) reply.header("X-Eigen-Api-Version", "1");
    return payload;
  });

  authRoutes(app); mijRoutes(app);
  capabilityRoutes(app);
  calendarRoutes(app);
  await app.register(async (s) => mailRoutes(s));
  await app.register(async (s) => photoRoutes(s));
  await app.register(albumLinkRoutes);
  await app.register(async (s) => clusterRoutes(s));
  await app.register(async (s) => settingsRoutes(s));
  await app.register(async (s) => indelingRoutes(s));
  await app.register(async (s) => huisstijlRoutes(s)); await app.register(async (s) => ondertekeningRoutes(s)); await app.register(async (s) => machtigRoutes(s));
  await app.register(async (s) => inrichtenRoutes(s));
  await app.register(async (s) => importRoutes(s));
  await app.register(async (s) => timeMachineRoutes(s));
  await app.register(async (s) => gmailRoutes(s));
  await app.register(async (s) => kopieRoutes(s));
  await app.register(async (s) => mailStartRoutes(s));
  await app.register(async (s) => doenRoutes(s));
  await app.register(async (s) => overzettenRoutes(s));
  await app.register(async (s) => appDistRoutes(s));
  await app.register(async (s) => usersRoutes(s));
  await app.register(async (s) => kostenRoutes(s));
  await app.register(async (s) => toegangRoutes(s));
  await app.register(async (s) => rechtRoutes(s));
  await app.register(async (s) => gebruikRoutes(s));
  await app.register(async (s) => gebruikscijferRoutes(s));
  await app.register(async (s) => groepRoutes(s));
  await app.register(async (s) => uitbreidingRoutes(s));
  await app.register(async (s) => vertrekRoutes(s));
  await app.register(async (s) => eigenaarRoutes(s));
  await app.register(async (s) => domeinRoutes(s)); await app.register(mailprogrammas); await app.register(mailKlaar);
  await app.register(async (s) => beleidRoutes(s));
  await app.register(async (s) => backupsRoutes(s));
  await app.register(async (s) => bewakingRoutes(s)); await app.register(async (s) => achtergrondRoutes(s)); await app.register(async (s) => zekerheidRoutes(s)); await app.register(async (s) => kastjesRoutes(s)); await app.register(async (s) => thuiskastjeRoutes(s)); await app.register(async (s) => verbandRoutes(s)); await app.register(watNieuwRoutes); await app.register(async (s) => complianceRoutes(s)); await app.register(privacyPagina); await app.register(async (s) => veiligwerkenRoutes(s)); await app.register(async (s) => versleutelingRoutes(s)); await app.register(async (s) => backuptestRoutes(s)); await app.register(async (s) => centraallogRoutes(s)); await app.register(async (s) => thuiskopieRoutes(s)); await app.register(kastjeRoutes); await app.register(async (s) => telefoonkopieRoutes(s));
  await app.register(async (s) => accountSecurityRoutes(s));
  await app.register(async (s) => passkeyRoutes(s));
  await app.register(async (s) => telefoonRoutes(s));
  await app.register(async (s) => bedrijfRoutes(s)); await app.register(async (s) => programmaRoutes(s));
  await app.register(async (s) => pushRoutes(s));
  await app.register(async (s) => meldingRoutes(s));
  await app.register(async (s) => standRoutes(s)); await app.register(async (s) => lijnRoutes(s));
  await app.register(async (s) => foutenRoutes(s)); await app.register(async (s) => zelfcontroleRoutes(s)); await app.register(async (s) => inbraakRoutes(s)); probleemRoutes(app);
  await app.register(async (s) => veiligheidRoutes(s)); await app.register(async (s) => eisenRoutes(s)); await app.register(async (s) => gastenBeheer(s)); await app.register(async (s) => noodhulpRoutes(s)); await app.register(async (s) => techniekRoutes(s)); await app.register(async (s) => ineensRoutes(s)); await app.register(async (s) => onderhoudRoutes(s)); await app.register(toestelRoutes);
  await app.register(async (s) => outboxRoutes(s));
  await app.register(async (s) => gemakRoutes(s));
  for (const g of GEDRAGEN) await app.register(async (s) => g.routes(s));
  await app.register(async (s) => postvakRoutes(s)); await app.register(async (s) => postTeamRoutes(s));
  await app.register(async (s) => adressenRoutes(s)); await app.register(async (s) => bijlageRoutes(s)); await app.register(async (s) => deellinkRoutes(s));
  await app.register(async (s) => koppelingRoutes(s)); await app.register(async (s) => terugRoute(s)); await app.register(async (s) => gdriveRoutes(s)); await app.register(async (s) => eldersRoutes(s)); await app.register(async (s) => bijhoudenRoutes(s)); await app.register(async (s) => bedrijfOverRoutes(s)); await app.register(async (s) => telefoonAgendaRoutes(s)); await app.register(async (s) => sleutelRoutes(s)); await app.register(async (s) => seintjeRoutes(s)); await app.register(async (s) => appRoutes(s)); await app.register(async (s) => apiRoutes(s));
  await app.register(async (s) => regelRoutes(s)); await app.register(async (s) => gewoonRoutes(s)); await app.register(automatischRoutes);
  await app.register(async (s) => labelRoutes(s));
  await app.register(async (s) => nieuwsbriefRoutes(s));
  await app.register(async (s) => wegwerpRoutes(s));
  await app.register(async (s) => sjabloonRoutes(s));
  await app.register(async (s) => gastenRoutes(s));
  await app.register(async (s) => volgenRoutes(s));
  await app.register(async (s) => reeksRoutes(s));
  await app.register(async (s) => boekenRoutes(s)); await app.register(async (s) => meekijkRoutes(s));
  await app.register(async (s) => samenRoutes(s)); await app.register(teamRoutes); await app.register(onkostenRoutes); await app.register(roosterRoutes); await app.register(ticketRoutes); await app.register(apparaatRoutes); await app.register(ticketPaginas); await app.register(verenigingRoutes); await app.register(vragenlijstRoutes); await app.register(async (s) => papierRoutes(s)); await app.register(setsRoutes); await app.register(bedrijfInrichtRoutes);
  await app.register(async (s) => snoozeRoutes(s));
  await app.register(async (s) => inviteRoutes(s));
  await app.register(async (s) => sharingRoutes(s)); await app.register(async (s) => verbondenRoutes(s)); await app.register(ocmRoutes); await app.register(mappenDav); await app.register(fotosUit); await app.register(kennisPaginas);
  await app.register(async (s) => filterRoutes(s));
  await app.register(async (s) => spamRoutes(s));
  await app.register(async (s) => virusRoutes(s));
  await app.register(async (s) => contactRoutes(s));
  await app.register(async (s) => adresboekRoutes(s)); await app.register(async (s) => dubbelRoutes(s)); await app.register(async (s) => contactFotoRoutes(s)); await app.register(async (s) => telefoonContactRoutes(s)); await app.register(async (s) => contactLijstRoutes(s));
  await app.register(davRoutes); meldadresRoute(app);
  await app.register(async (s) => exportRoutes(s));
  await app.register(async (s) => photoToolRoutes(s));
  await app.register(async (s) => faceRoutes(s));
  await app.register(async (s) => inhoudRoutes(s));
  await app.register(async (s) => betekenisRoutes(s));
  await app.register(async (s) => resourceRoutes(s));
  await app.register(async (s) => opslagRoutes(s)); await app.register(async (s) => bewaartermijnRoutes(s));
  await app.register(async (s) => zoekRoutes(s));
  await app.register(async (s) => assistentRoutes(s));
  await app.register(async (s) => bestandenRoutes(s));
  await app.register(async (s) => bewerkenRoutes(s)); await app.register(async (s) => plaatjesRoutes(s));
  await app.register(async (s) => versieRoutes(s));
  await app.register(async (s) => delenRoutes(s)); await app.register(async (s) => gezienRoutes(s));
  await app.register(async (s) => scanRoutes(s));
  await app.register(linkRoutes);
  await app.register(async (s) => nabestaandenRoutes(s)); await app.register(nabestaandenPaginas);
  await app.register(async (s) => ontvangRoutes(s)); await app.register(ontvangPaginas);
  await app.register(async (s) => takenRoutes(s));
  await app.register(async (s) => notitieRoutes(s)); await app.register(async (s) => notitieHerhaalRoutes(s)); await app.register(async (s) => notitieVersieRoutes(s)); await app.register(async (s) => samenTypenRoutes(s)); await app.register(async (s) => chatRoutes(s)); await app.register(async (s) => wikiRoutes(s));
  await app.register(async (s) => klantRoutes(s)); await app.register(async (s) => inleesRoutes(s)); await app.register(async (s) => urenRoutes(s)); await app.register(async (s) => urenSamenRoutes(s)); await app.register(async (s) => factuurRoutes(s)); await app.register(async (s) => oudRoutes(s)); await app.register(async (s) => betaallinkRoutes(s)); await app.register(async (s) => inkoopRoutes(s)); await app.register(async (s) => websiteRoutes(s)); await app.register(async (s) => overzetRoutes(s)); await app.register(async (s) => boekhoudRoutes(s)); await app.register(async (s) => weekRoutes(s)); await app.register(async (s) => omgevingRoutes(s)); await app.register(async (s) => jaarRoutes(s)); await app.register(async (s) => geldRoutes(s)); await app.register(async (s) => herhaalRoutes(s)); await app.register(async (s) => offerteRoutes(s)); await app.register(async (s) => afsprakenRoutes(s)); await app.register(async (s) => briefjeRoutes(s)); await app.register(async (s) => klantpaginaRoutes(s)); await app.register(bestelRoutes); await app.register(klantpaginaPaginas); await app.register(tekenRoutes); await app.register(async (s) => abonnementRoutes(s)); await app.register(async (s) => aanleverRoutes(s));
  await app.register(gezinRoutes);
  await app.register(async (s) => kluisRoutes(s)); await app.register(geheimlinkRoutes); await app.register(async (s) => appbackupRoutes(s));
  await luisteren(app);
  await app.register(persoonlijkRoutes); persoonlijkRondes(app); await app.register(webtaakRoutes); webtaakRondes(app);
  await app.register(bestandenDavRoutes); await app.register(computerDavRoutes); await app.register(async (s) => computerRoutes(s)); await app.register(thuisDavRoutes);
  vasteRondes(app);
  app.get("/healthz", async () => ({ ok: true, ...(runtime.opgevolgd() ? { opgevolgd: true } : {}) }));
  return app;
}

