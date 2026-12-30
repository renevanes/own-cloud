import { alsBestand as spotifyBestand } from "./luisteren/spotify.js";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import Database from "better-sqlite3";
import { ZipArchive } from "archiver";
import type { FastifyInstance } from "fastify";
import { db } from "./db.js";
import { requireAuth, uid } from "./auth.js";
import { blobSlot, ensureLocal } from "./blobs.js";
import { eersteDiep, zipMist } from "./opslag/archief/merk.js";
import { exportIcs } from "./calendar/ics.js";
import type { EventRow } from "./calendar/recurrence.js";
import { getUser } from "./users.js";
import { boundedWork } from "./work.js";
import { pathOf } from "./bestanden/store.js";
import { beeld, type FotoRij, type Recept } from "./photos/beeld.js";
import { door } from "./stroom.js";
import { object } from "./apiContract.js";
import { SlotZip, WACHTWOORD } from "./slotzip.js";

const selections = {
  messages: "SELECT * FROM messages WHERE id IN (SELECT id FROM messages WHERE user_id=?) ORDER BY id",
  attachments: "SELECT a.* FROM attachments a JOIN messages m ON m.id=a.message_id WHERE m.user_id=?",
  environments: "SELECT id,naam,soort,kleur,vast,uren FROM omgevingen WHERE user_id=?",
  environmentItems: "SELECT soort,ding,omgeving_id FROM omgeving_plek WHERE user_id=?",
  environmentMoves: "SELECT van,naar,kopie,naam,aantal,op FROM omgeving_verhuis WHERE user_id=?",
  calendars: "SELECT * FROM calendars WHERE user_id=?",
  events: "SELECT * FROM events WHERE user_id=?",
  photos: "SELECT * FROM photos WHERE user_id=?",
  albums: "SELECT * FROM albums WHERE user_id=?",
  albumPhotos: "SELECT ap.* FROM album_photos ap JOIN albums a ON a.id=ap.album_id WHERE a.user_id=?",
  files: "SELECT id,parent_id,is_folder,name,size,sha256,created,updated,deleted_at FROM files WHERE user_id=? ORDER BY id",
  fileLabels: "SELECT file_id,label,created FROM file_labels WHERE user_id=?",
  scannedText: "SELECT t.file_id,t.text FROM file_text t WHERE t.user_id=? AND t.status='done'",
  attachmentText: "SELECT t.id AS attachment_id,t.text FROM bijlage_tekst t WHERE t.user_id=? AND t.text <> ''",
  contacts: "SELECT * FROM contacts WHERE user_id=? ORDER BY name",
  addressBooks: "SELECT id,name,gemaakt FROM adresboeken WHERE user_id=?",
  addressBookContacts: "SELECT cb.* FROM contact_boek cb JOIN adresboeken b ON b.id=cb.boek_id WHERE b.user_id=?",
  nextOfKin: "SELECT naam,delen,dagen,gemaakt FROM nabestaanden WHERE user_id=?",
  drafts: "SELECT id,mail,updated FROM mail_drafts WHERE user_id=?",
  outbox: "SELECT * FROM mail_outbox WHERE user_id=?",
  deliveries: "SELECT d.* FROM mail_delivery d JOIN mail_outbox o ON o.id=d.outbox_id WHERE o.user_id=?",
  rules: "SELECT * FROM mail_rules WHERE user_id=?",
  ruleDetails: "SELECT * FROM mail_rule_extra WHERE user_id=?",
  labels: "SELECT * FROM mail_labels WHERE user_id=?",
  guests: "SELECT * FROM event_guests WHERE user_id=?",
  mailTemplates: "SELECT value FROM settings WHERE key='mail_templates:' || CAST(? AS INTEGER)",
  mailPreferences: "SELECT * FROM mail_prefs WHERE user_id=?",
  snoozed: "SELECT * FROM mail_snooze WHERE user_id=?",
  invitations: "SELECT * FROM mail_invites WHERE user_id=?",
  notes: "SELECT id,title,body,pinned,created,updated,deleted_at FROM user_notes WHERE user_id=? ORDER BY id",
  wikiSpaces: "SELECT id,name,uitleg,gemaakt FROM wiki_ruimtes WHERE user_id=? AND deleted_at IS NULL ORDER BY id",
  wikiPages: "SELECT p.id,p.ruimte_id,p.boven,p.plek,p.titel,p.tekst,p.labels,p.sjabloon,p.gemaakt,p.gewijzigd FROM wiki_paginas p JOIN wiki_ruimtes r ON r.id=p.ruimte_id WHERE r.user_id=? AND r.deleted_at IS NULL AND p.deleted_at IS NULL ORDER BY p.ruimte_id,p.id",
  wikiAttachments: "SELECT b.id,b.pagina_id,b.file_id,b.naam FROM wiki_bijlagen b JOIN wiki_paginas p ON p.id=b.pagina_id JOIN wiki_ruimtes r ON r.id=p.ruimte_id WHERE r.user_id=? ORDER BY b.id",
  wikiComments: "SELECT c.pagina_id,c.maker,c.tekst,c.citaat,c.gemaakt FROM wiki_reacties c JOIN wiki_paginas p ON p.id=c.pagina_id JOIN wiki_ruimtes r ON r.id=p.ruimte_id WHERE r.user_id=? ORDER BY c.id",
  taskLists: "SELECT id,name,created FROM task_lists WHERE user_id=? ORDER BY id",
  // Gesprekken waar je in zit, met wat je daar nu ziet: dus ook wat anderen aan je schreven.
  chatMessages: `SELECT g.id AS gesprek,g.soort,g.naam,b.nr,b.user_id AS van_id,COALESCE((SELECT COALESCE(NULLIF(name,''),localpart) FROM users u WHERE u.id=b.user_id),(SELECT value FROM settings WHERE key='owner_name' AND b.user_id=COALESCE((SELECT value+0 FROM settings WHERE key='owner_id'),1))) AS van,b.user_id=l.user_id AS ik,b.tekst,b.antwoord_op,b.gemaakt,b.gewijzigd,(SELECT group_concat(naam,', ') FROM chat_bijlagen WHERE bericht_id=b.id) AS bijlagen
    FROM chat_leden l JOIN chat_gesprekken g ON g.id=l.gesprek_id JOIN chat_berichten b ON b.gesprek_id=g.id AND b.nr>l.vanaf WHERE l.user_id=? AND b.weg=0 AND b.wat IS NULL ORDER BY g.id,b.nr`,
  tasks: "SELECT id,list_id,title,note,due,remind_at,repeat,tz,done_at,created,updated,deleted_at FROM tasks WHERE user_id=? ORDER BY id",
  taskComments: "SELECT r.id,r.task_id,r.user_id,r.tekst AS text,r.created FROM taak_reacties r JOIN tasks t ON t.id=r.task_id WHERE t.user_id=? ORDER BY r.id",
  retentionRules: "SELECT soort,ding,termijn,vanaf,vast,daarna,gemaakt,gewijzigd FROM bewaarregels WHERE user_id=? ORDER BY gemaakt",
  lockedFiles: "SELECT file_id,tot,reden,gemaakt FROM vastgezet WHERE user_id=? ORDER BY file_id",
  retentionLog: "SELECT naam,soort,termijn,aantal,bytes,oudste,nieuwste,op FROM bewaar_verslag WHERE user_id=? ORDER BY op",
  // Wie iets opende wat jij deelde, en wat jij zelf opende van een ander.
  fileViews: "SELECT file_id,hoe,wie,naam,dag,keer,opgehaald,laatst FROM bestand_gezien WHERE user_id=? ORDER BY dag,file_id",
  myFileViews: "SELECT file_id,dag,keer,opgehaald,laatst FROM bestand_gezien WHERE hoe='mens' AND wie=CAST(? AS TEXT) ORDER BY dag,file_id",
  fileVersions: "SELECT id,file_id,size,sha256,updated,vervangen FROM file_versions WHERE user_id=? ORDER BY id",
  people: "SELECT id,name,created FROM face_people WHERE user_id=? ORDER BY id",
  photoPeople: "SELECT DISTINCT photo_id,person_id FROM faces WHERE user_id=? AND person_id IS NOT NULL",
  photoEdits: "SELECT b.photo_id,b.recept,b.gewijzigd FROM foto_bewerkingen b JOIN photos p ON p.id=b.photo_id WHERE p.user_id=?",
  followedCalendars: "SELECT calendar_id,soort,bron FROM agenda_volgen WHERE user_id=?",
  bookingPages: "SELECT id,titel,keuzes,aan,gemaakt FROM boekingspaginas WHERE user_id=?",
  bookings: "SELECT id,pagina_id,uid,naam,gemaakt,eind,afgezegd FROM boekingen WHERE user_id=?",
  disposableAddresses: "SELECT localpart,doel,aan,gemaakt FROM wegwerpadressen WHERE user_id=?",
  senders: "SELECT adres,naam,geblokkeerd,afgemeld FROM mail_afzender WHERE user_id=?",
  papers: "SELECT id,status,bron,file_id,naam,afzender,soort,titel,datum,begin,eind,opzeg,verlengt,bedrag,per,valuta,kenmerk,notitie,vooraf,opgezegd,vervangen,gemaakt FROM papieren WHERE user_id=? ORDER BY gemaakt",
  webTasks: "SELECT naam,adres,waar,stappen,schema,map,gemaakt,gelukt FROM webtaken WHERE user_id=? ORDER BY gemaakt",
  webTaskRuns: "SELECT t.naam,k.begon,k.waar,k.reden,k.nieuw,k.gelezen FROM webtaak_keren k JOIN webtaken t ON t.id=k.taak_id WHERE k.user_id=? ORDER BY k.begon",
  secretLinks: "SELECT id,soort,naam,slot,max,opened,last_opened,created,expires FROM geheimlinks WHERE user_id=? ORDER BY created",
  signing: "SELECT id,titel,bericht,status,taal,file_id,sha256,klaar_id,klaar_sha,klaar_op,contract,gemaakt FROM teken_stukken WHERE user_id=? ORDER BY gemaakt",
  signers: "SELECT id,stuk_id,naam,mail,ik,status,op,tekende,reden,ip,toestel,code FROM teken_mensen WHERE user_id=? ORDER BY stuk_id,nr",
  signingLog: "SELECT stuk_id,op,wat,wie FROM teken_log WHERE user_id=? ORDER BY op",
  contractTexts: "SELECT naam,soort,taal,tekst,gemaakt FROM teken_teksten WHERE user_id=? ORDER BY gemaakt",
  expenses: "SELECT id,soort,stand,file_id,naam,winkel,datum,bedrag,btw,meters,tarief,van,naar,retour,categorie,omschrijving,project,met,gevraagd,besluit,reden,betaald,gemaakt FROM onkosten WHERE user_id=? ORDER BY gemaakt",
  expenseAccount: "SELECT iban,naam FROM onkosten_rekening WHERE user_id=?",
  shifts: "SELECT id,dag,begin,eind,pauze,taak,notitie FROM diensten WHERE user_id=? ORDER BY dag,begin",
  devices: "SELECT id,naam,soort,nummer,model,serie,plek,stand,garantie FROM apparaten WHERE user_id=? ORDER BY id",
  tickets: "SELECT id,soort,stand,titel,tekst,oplossing,cijfer,voorrang,gemaakt,opgelost,gesloten FROM tickets WHERE melder=? ORDER BY id",
  // Meldingen van klanten horen bij het loket. Staat er geen groep achter, dan is dat van de eigenaar.
  clientTickets: "SELECT t.id,b.naam,b.mail,b.telefoon,b.klant_id,b.via,t.soort,t.stand,t.titel,t.tekst,t.oplossing,t.gemaakt,t.opgelost,t.gesloten FROM ticket_buiten b JOIN tickets t ON t.id=b.ticket_id JOIN ticket_loketten l ON l.id=t.loket WHERE ?=1 AND l.groep_id IS NULL ORDER BY t.id",
  ticketReplies: "SELECT ticket_id,tekst,tijd FROM ticket_regels WHERE wie=? AND soort<>'stap' ORDER BY id",
  unavailable: "SELECT weekdag,dag,begin,eind FROM rooster_niet WHERE user_id=?",
  questionnaires: "SELECT id,titel,uitleg,vragen,status,tot,anoniem,samen,gemaakt FROM vragenlijsten WHERE user_id=? ORDER BY gemaakt",
  // Van een anonieme lijst pas vanaf drie antwoorden, net als op het scherm (src/vragenlijsten).
  questionnaireAnswers: "SELECT a.lijst_id,a.naam,a.antwoorden,a.gemaakt FROM vragenlijst_antwoorden a JOIN vragenlijsten l ON l.id=a.lijst_id WHERE l.user_id=? AND (l.anoniem=0 OR (SELECT COUNT(*) FROM vragenlijst_antwoorden x WHERE x.lijst_id=l.id)>=3)",
  myAnswers: "SELECT l.titel,l.vragen,a.antwoorden,a.gemaakt FROM vragenlijst_antwoorden a JOIN vragenlijsten l ON l.id=a.lijst_id WHERE a.user_id=?",
  books: "SELECT sha256,titel,maker,hoofdstuk,teken,deel,klaar,gelezen FROM ereader_boeken WHERE user_id=?",
  bookMarks: "SELECT sha256,hoofdstuk,van,tot,tekst,notitie,gemaakt FROM ereader_merken WHERE user_id=?",
  readingList: "SELECT url,titel,map,maker,begin,tekst,gemaakt,gelezen,bladwijzer FROM later_lezen WHERE user_id=? AND weg IS NULL",
  personal: "SELECT id,deel,soort,sleutel,moment,kort,data,gemaakt FROM persoonlijk WHERE user_id=? AND soort<>'sleutel' ORDER BY deel,soort,moment",
  // Gezin: van de gezinnen waar je in zit. Wat alleen voor ouders is, krijgt alleen een ouder mee, en een kind alleen het eigen zakgeld.
  familyGroceries: "SELECT b.user_id AS gezin,b.naam,b.aantal,b.gang,b.af FROM boodschappen b JOIN groep_leden l ON l.groep_id=b.user_id WHERE l.user_id=?",
  familyRecipes: "SELECT r.* FROM recepten r JOIN groep_leden l ON l.groep_id=r.user_id WHERE l.user_id=?",
  familyMeals: "SELECT w.* FROM weekmenu w JOIN groep_leden l ON l.groep_id=w.user_id WHERE l.user_id=?",
  familyChores: "SELECT k.* FROM klusjes k JOIN groep_leden l ON l.groep_id=k.user_id WHERE l.user_id=?",
  pocketMoney: "SELECT z.* FROM zakgeld z JOIN groep_leden l ON l.groep_id=z.user_id WHERE l.user_id=? AND (l.beheer=1 OR z.wie=l.user_id)",
  familyBoard: "SELECT p.* FROM prikbord p JOIN groep_leden l ON l.groep_id=p.user_id WHERE l.user_id=?",
  familyDetails: "SELECT g.* FROM gezin_gegevens g JOIN groep_leden l ON l.groep_id=g.user_id WHERE l.user_id=? AND (l.beheer=1 OR g.ouders=0)",
  clients: "SELECT * FROM klanten WHERE user_id=? ORDER BY naam",
  clientProjects: "SELECT * FROM klant_projecten WHERE user_id=?",
  clientContacts: "SELECT * FROM klant_contact WHERE user_id=? ORDER BY moment",
  clientLinks: "SELECT klant_id,soort,ding FROM klant_koppelingen WHERE user_id=?",
  hours: "SELECT * FROM uren WHERE user_id=? ORDER BY dag",
  trips: "SELECT * FROM ritten WHERE user_id=? ORDER BY dag",
  invoices: "SELECT * FROM facturen WHERE user_id=? ORDER BY datum,volg",
  purchaseInvoices: "SELECT id,soort,file_id,naam,status,leverancier,nummer,datum,vervalt,incl,btw,valuta,iban,categorie,notitie,betaald,betalen,gemaakt FROM inkoop WHERE user_id=? ORDER BY datum,gemaakt",
  suppliers: "SELECT id,naam,kenmerken,categorie,gemaakt FROM leveranciers WHERE user_id=? ORDER BY naam",
  quotes: "SELECT id,klant_id,nummer,datum,geldig_tot,status,regels,excl,btw,incl,door,antwoord FROM offertes WHERE user_id=? ORDER BY gemaakt",
  recurringInvoices: "SELECT klant_id,regels,elke,volgende,uren,aan FROM factuur_herhalen WHERE user_id=?",
  agreements: "SELECT klant_id,soort,naam,minuten,bedrag,begin,eind FROM klant_afspraken WHERE user_id=? ORDER BY begin",
  timesheets: "SELECT klant_id,van,tot,minuten,inhoud,status,door,antwoord FROM urenbriefjes WHERE user_id=? ORDER BY gemaakt",
  clientPages: "SELECT klant_id,tekst,vragen,vanzelf,expires FROM klant_paginas WHERE user_id=?",
  clientPageItems: "SELECT p.klant_id,d.soort,d.ding FROM klant_pagina_dingen d JOIN klant_paginas p ON p.id=d.pagina_id WHERE d.user_id=?",
  clientQuestions: "SELECT klant_id,naam,tekst,gemaakt,antwoord,beantwoord FROM klant_vragen WHERE user_id=? ORDER BY gemaakt",
  orderForms: "SELECT id,titel,aan,inhoud,gemaakt FROM bestelformulieren WHERE user_id=?",
  orders: "SELECT id,formulier_id,titel,soort,nummer,status,naam,mail,inhoud,excl,btw,incl,klant_id,offerte_id,factuur_id,bericht,klaar_op,herroepen,herroep_tekst,gemaakt FROM bestellingen WHERE user_id=? ORDER BY gemaakt",
  products: "SELECT naam,eenheid,prijs,btw FROM producten WHERE user_id=? ORDER BY naam",
  invoicesFromElsewhere: "SELECT factuur_id,file_id FROM factuur_oud WHERE user_id=?",
  invoiceReminders: "SELECT factuur_id,dag FROM factuur_herinneringen WHERE user_id=? ORDER BY dag",
  bankTransactions: "SELECT rekening,dag,bedrag,naam,iban,tekst,status FROM bank_regels WHERE user_id=? ORDER BY dag,id",
  vatReturns: "SELECT jaar,kwartaal,dag,saldo FROM btw_aangiften WHERE user_id=? ORDER BY jaar,kwartaal",
  companyDetails: "SELECT maker,gegevens FROM factuur_zaken WHERE user_id=?",
  companyVatReturns: "SELECT maker,jaar,kwartaal,dag,saldo FROM btw_zaken WHERE user_id=? ORDER BY maker,jaar,kwartaal",
  invoicePayments: "SELECT factuur_id,dag,bedrag FROM factuur_betalingen WHERE user_id=? ORDER BY dag",
  invoiceCompany: "SELECT gegevens FROM factuur_bedrijf WHERE user_id=?",
  invoiceClients: "SELECT klant_id,gegevens FROM klant_factuur WHERE user_id=?",
  // De kluis blijft versleuteld; hoe je hem opent staat in TRUST.md.
  vault: "SELECT id,sleutels,versie FROM kluizen WHERE user_id=?",
  vaultItems: "SELECT id,kop,versie,delen,deleted_at FROM kluis_items WHERE user_id=? AND klaar=1 ORDER BY id",
  appBackups: "SELECT id,pad,grootte,delen,dicht,gewijzigd,deleted_at FROM appbackups WHERE user_id=? AND klaar=1 ORDER BY id",
  tags: "SELECT t.* FROM photo_tags t JOIN photos p ON p.id=t.photo_id WHERE p.user_id=?",
  recognizedText: "SELECT t.* FROM photo_text t JOIN photos p ON p.id=t.photo_id WHERE p.user_id=?",
};
export function exportPreview(user: number) {
  const count = (table: string) => db.prepare(`SELECT COUNT(*) FROM ${table} WHERE user_id=?`).pluck().get(user) as number;
  const bytes = db.prepare("SELECT COALESCE(SUM(size),0) FROM (SELECT size FROM messages WHERE user_id=? UNION ALL SELECT size FROM photos WHERE user_id=? UNION ALL SELECT size FROM files WHERE user_id=? UNION ALL SELECT size FROM file_versions WHERE user_id=? UNION ALL SELECT size FROM kluis_delen WHERE user_id=? UNION ALL SELECT size FROM appbackup_delen WHERE user_id=? UNION ALL SELECT a.size FROM attachments a JOIN messages m ON m.id=a.message_id WHERE m.user_id=?)").pluck().get(user, user, user, user, user, user, user) as number;
  return { messages: count("messages"), events: count("events"), photos: count("photos"), files: db.prepare("SELECT COUNT(*) FROM files WHERE user_id=? AND is_folder=0").pluck().get(user) as number, contacts: count("contacts"), drafts: count("mail_drafts"), outbox: count("mail_outbox"), bytes, format: "zip", includesDeletedPhotos: true, includesSecrets: false };
}
/**
 * Het wachtwoord voor een download die op slot gaat. De download zelf is een gewone link, want zo haalt ook de telefoon hem op; een wachtwoord hoort
 * niet in een adres (logboeken, geschiedenis). Daarom eerst een bon, die alleen voor jou geldt en na een kwartier verloopt. Alleen in het geheugen.
 * Het dossier voor een auditor (src/compliance) gebruikt dezelfde bon.
 */
const bonnen = new Map<string, { user: number; wachtwoord: string; tot: number }>(), KWARTIER = 15 * 60_000;
export function geldig(bon: string, user: number) {
  for (const [k, b] of bonnen) if (b.tot < Date.now()) bonnen.delete(k);
  const b = bonnen.get(bon); return b?.user === user ? b.wachtwoord : null;
}

export function exportRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.get("/api/export/preview", async (req) => exportPreview(uid(req)));
  app.post<{ Body: { wachtwoord: string } }>("/api/export/slot", { schema: { body: object({ wachtwoord: { type: "string", maxLength: 200 } }, ["wachtwoord"]) } }, async (req, reply) => {
    const { wachtwoord } = req.body;
    if (!new RegExp(WACHTWOORD).test(wachtwoord)) return reply.code(400).send({ error: "Kies minstens 14 tekens: gewone letters, cijfers en leestekens, zonder accenten." });
    geldig("", 0); const bon = crypto.randomBytes(24).toString("base64url"); bonnen.set(bon, { user: uid(req), wachtwoord, tot: Date.now() + KWARTIER });
    return { bon };
  });
  app.get<{ Querystring: { bon?: string } }>("/api/export/download", { schema: { querystring: object({ bon: { type: "string", maxLength: 64 } }) } }, async (req, reply) => boundedWork("exports", 2, async () => {
    const userId = uid(req), user = getUser(userId)!, wachtwoord = req.query.bon ? geldig(req.query.bon, userId) : null;
    // Nooit stilletjes zonder slot als er een gevraagd was.
    if (req.query.bon && !wachtwoord) return reply.code(410).type("text/plain; charset=utf-8").send("Deze download is verlopen. Begin opnieuw bij Je gegevens meenemen.");
    // Staat er iets alleen in het diepe archief, dan zeggen we dat liever nu dan halverwege.
    const diep = db.prepare("SELECT 1 FROM opslag_vast WHERE user_id=? AND wijze='diep' LIMIT 1").get(userId) ? eersteDiep(db.prepare("SELECT id, path FROM files WHERE user_id=? AND is_folder=0").all(userId) as { id: number; path: string | null }[]) : null;
    if (diep && !(await ensureLocal(diep, { stil: true }))) { const waarom = zipMist(diep); if (waarom) return reply.code(409).type("text/plain; charset=utf-8").send(waarom); }
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-export-"));
    const archive = new ZipArchive({ zlib: { level: 3 } });
    let copy: Database.Database | undefined;
    const abort = () => { if (!reply.raw.writableFinished) archive.abort(); };
    try {
      // A consistent SQLite copy keeps exports independent of concurrent edits without a long read transaction.
      const file = path.join(tmp, "snapshot.sqlite");
      await db.backup(file); fs.chmodSync(file, 0o600); copy = new Database(file, { readonly: true });
      archive.on("error", (e) => { archive.abort(); reply.raw.destroy(e); });
      reply.raw.on("close", abort);
      reply.header("Content-Disposition", `attachment; filename="eigen-cloud-export${wachtwoord ? "-op-slot" : ""}.zip"`).type("application/zip");
      reply.send(wachtwoord ? door(archive, new SlotZip("eigen-cloud-export.zip", wachtwoord)) : archive);
      const manifest: { name: string; bytes: number; sha256: string }[] = [];
      const addText = (text: string, name: string) => {
        archive.append(text, { name }); manifest.push({ name, bytes: Buffer.byteLength(text), sha256: crypto.createHash("sha256").update(text).digest("hex") });
      };
      const snapshot = copy;
      function* metadata() {
        yield `{"format":1,"user":${JSON.stringify({ id: user.id, name: user.name, address: user.address })}`;
        for (const [name, sql] of Object.entries(selections)) {
          yield `,${JSON.stringify(name)}:[`; let first = true;
          for (const row of snapshot.prepare(sql).iterate(userId)) { if (!first) yield ","; yield JSON.stringify(row); first = false; }
          yield "]";
        }
        yield "}";
      }
      const metadataHash = crypto.createHash("sha256"); let metadataBytes = 0;
      const digest = new Transform({ transform(chunk: Buffer, _enc, cb) { metadataHash.update(chunk); metadataBytes += chunk.length; cb(null, chunk); } });
      const metadataDone = new Promise<void>((resolve, reject) => { digest.on("end", resolve); digest.on("error", reject); archive.on("error", reject); archive.on("close", () => { if (!reply.raw.writableFinished) reject(new Error("Export afgebroken")); }); });
      archive.append(door(Readable.from(metadata()), digest), { name: "metadata.json" });
      addText(exportIcs(copy.prepare(selections.events).all(userId) as EventRow[]), "agenda.ics");
      addText((copy.prepare("SELECT vcard FROM contacts WHERE user_id=? ORDER BY id").all(userId) as { vcard: string }[]).map((c) => c.vcard).join(""), "contacten.vcf");
      if (copy.prepare("SELECT 1 FROM spotify_lijsten WHERE user_id=?").get(userId)) addText(spotifyBestand(userId, copy), "spotify-backup.json");
      const appendFile = async (rel: string, name: string) => {
        if (archive.destroyed) throw new Error("Export afgebroken");
        const local = await ensureLocal(rel, { stil: true }); if (!local) throw new Error(zipMist(rel) ?? "Een bestand ontbreekt; controleer eerst je back-up");
        // Alles hoort erin, maar een besmet bestand mag thuis niet met één tik openen.
        if (blobSlot.waarom?.(rel)) name += ".op-slot";
        const h = crypto.createHash("sha256"); for await (const b of fs.createReadStream(local)) h.update(b);
        manifest.push({ name, bytes: fs.statSync(local).size, sha256: h.digest("hex") }); archive.file(local, { name });
      };
      for (const m of copy.prepare("SELECT id,raw_path FROM messages WHERE id IN (SELECT id FROM messages WHERE user_id=?) ORDER BY id").iterate(userId) as Iterable<any>) if (m.raw_path) await appendFile(m.raw_path, `mail/${m.id}.eml`);
      for (const a of copy.prepare(selections.attachments).iterate(userId) as Iterable<any>) await appendFile(a.path, `bijlagen/${a.id}-${path.basename(a.filename ?? "bijlage").replace(/[^\p{L}\p{N}._-]/gu, "_").slice(0, 180)}`);
      for (const p of copy.prepare("SELECT id,path,filename FROM photos WHERE user_id=? ORDER BY id").iterate(userId) as Iterable<any>) await appendFile(p.path, `fotos/${p.id}${path.extname(p.filename).replace(/[^a-zA-Z0-9.]/g, "").slice(0, 12)}`);
      // Wat je aan een foto bewerkte zit niet in het origineel: die foto's ook zoals jij ze maakte. Eén voor één, want ze zijn groot.
      const nietGemaakt: string[] = [];
      for (const p of copy.prepare("SELECT p.id,p.sha256,p.path,p.thumb_path,p.mime,p.size,p.filename,p.is_video,b.recept FROM foto_bewerkingen b JOIN photos p ON p.id=b.photo_id WHERE p.user_id=? ORDER BY p.id").all(userId) as (FotoRij & { recept: string })[]) {
        if (archive.destroyed) throw new Error("Export afgebroken");
        const name = `fotos-bewerkt/${p.id}.jpg`, b = await beeld(p, "vol", { recept: JSON.parse(p.recept) as Recept }).catch(() => null);
        // Lukt er een niet, dan gaat de rest gewoon door: het origineel en het recept zitten er al in.
        if (!b) { nietGemaakt.push(name); continue; }
        const inhoud = await fs.promises.readFile(b.file);
        manifest.push({ name, bytes: inhoud.length, sha256: crypto.createHash("sha256").update(inhoud).digest("hex") });
        await new Promise<void>((klaar, mis) => {
          const op = (e: { name: string }) => { if (e.name === name) { weg(); klaar(); } }, stop = () => { weg(); mis(new Error("Export afgebroken")); };
          const weg = () => { archive.off("entry", op); archive.off("error", stop); reply.raw.off("close", stop); };
          archive.on("entry", op); archive.on("error", stop); reply.raw.on("close", stop); archive.append(inhoud, { name });
        });
      }
      // Bestanden met hun eigen mappen; wat in de prullenbak ligt apart, want daar kunnen namen dubbel zijn.
      for (const f of copy.prepare("SELECT id,name,path,deleted_at FROM files WHERE user_id=? AND is_folder=0 ORDER BY id").all(userId) as any[])
        await appendFile(f.path, f.deleted_at ? `bestanden-prullenbak/${f.id}-${f.name}` : `bestanden/${pathOf(copy, f.id).map((p) => p.name).join("/")}`);
      for (const v of copy.prepare("SELECT v.id,v.path,f.name FROM file_versions v JOIN files f ON f.id=v.file_id WHERE v.user_id=? ORDER BY v.id").all(userId) as any[]) await appendFile(v.path, `bestanden-oude-versies/${v.id}-${v.name}`);
      for (const d of copy.prepare("SELECT d.item_id,d.n,d.path FROM kluis_delen d JOIN kluis_items i ON i.id=d.item_id WHERE d.user_id=? AND i.klaar=1 ORDER BY d.item_id,d.n").all(userId) as any[]) await appendFile(d.path, `kluis/${d.item_id}/${d.n}.versleuteld`);
      for (const b of copy.prepare("SELECT id,pad,grootte,deleted_at FROM appbackups WHERE user_id=? AND klaar=1 ORDER BY id").all(userId) as { id: string; pad: string; grootte: number; deleted_at: number | null }[]) {
        const delen = copy.prepare("SELECT path FROM appbackup_delen WHERE item_id=? ORDER BY n").pluck().all(b.id) as string[], h = crypto.createHash("sha256");
        async function* lees() { for (const p of delen) { const hier = await ensureLocal(p, { stil: true }); if (!hier) throw new Error("Een bestand ontbreekt; controleer eerst je back-up"); yield await fs.promises.readFile(hier); } }
        const name = b.deleted_at ? `back-ups-van-apps-opgeruimd/${b.id}-${path.basename(b.pad)}` : `back-ups-van-apps/${b.pad}`;
        for await (const stuk of lees()) h.update(stuk);
        manifest.push({ name, bytes: b.grootte, sha256: h.digest("hex") }); archive.append(Readable.from(lees(), { objectMode: false }), { name });
      }
      for (const o of copy.prepare("SELECT id,raw_path FROM mail_outbox WHERE user_id=? ORDER BY id").iterate(userId) as Iterable<any>) await appendFile(o.raw_path, `postvak-uit/${o.id}.eml`);
      await metadataDone;
      manifest.unshift({ name: "metadata.json", bytes: metadataBytes, sha256: metadataHash.digest("hex") });
      addText(JSON.stringify({ format: 1, createdAt: new Date().toISOString(), complete: true, ...(nietGemaakt.length ? { notMade: nietGemaakt } : {}), files: manifest }, null, 2), "manifest.json");
      await archive.finalize();
    } catch (e) {
      archive.abort();
      if (reply.sent) { reply.raw.destroy(e as Error); return reply; }
      throw e;
    } finally { copy?.close(); reply.raw.off("close", abort); fs.rmSync(tmp, { recursive: true, force: true }); }
    return reply;
  }));
}
