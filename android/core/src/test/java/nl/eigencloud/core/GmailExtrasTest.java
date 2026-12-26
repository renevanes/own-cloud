package nl.eigencloud.core;

import java.nio.file.Files;
import java.util.Map;

import nl.eigencloud.core.gmail.GmailApi;
import nl.eigencloud.core.gmail.GmailStore;
import nl.eigencloud.core.gmail.GmailSync;
import nl.eigencloud.core.gmail.Mime;

/** Signature, mail rules and the away message of "Gmail op deze telefoon", against the fake Gmail of GmailSyncTest. */
public class GmailExtrasTest {
    static final long DAY = GmailSyncTest.DAY;
    static final String ME = "rene.test@gmail.com";
    static GmailFake fake;
    static GmailApi api;
    static int seq;

    static Map<String, Object> call(String method, String path, Object body) { return GmailSyncTest.call(api, method, path, body); }

    static GmailSync.Result run() {
        GmailSync.Result r = GmailSyncTest.run(api);
        T.check(r.ok, "run ok: " + r.error);
        return r;
    }

    static GmailFake.Msg mail(String from, String to, String subject, String body, String extra) {
        return fake.add("From: " + from + "\nTo: " + to + "\nSubject: " + subject + "\nMessage-ID: <x" + (++seq) + "@example.org>\n" + (extra == null ? "" : extra)
                + "MIME-Version: 1.0\nContent-Type: text/plain; charset=utf-8\n\n" + body + "\n", System.currentTimeMillis(), "\\Inbox");
    }

    static GmailStore.Msg here(GmailFake.Msg m) { return api.store.get(GmailSyncTest.idOf(m)); }

    /** What Gmail writes on top of mail whose sender it checked. */
    static String checked(String domain) {
        return "Authentication-Results: mx.google.com;\n       dkim=pass header.i=@" + domain + " header.s=a;\n       spf=pass (google.com: domain of x) smtp.mailfrom=x@" + domain
                + ";\n       dmarc=pass (p=NONE sp=NONE dis=NONE) header.from=" + domain + "\n";
    }

    public static void main(String[] args) {
        T.main("GmailExtrasTest", () -> {
            GmailSyncTest.root = Files.createTempDirectory("gmail-extras").toFile();
            fake = GmailSyncTest.fake = new GmailFake();
            try {
                for (int i = 0; i < 3; i++) mail("Oud <oud@winkel.nl>", ME, "Oude aanbieding " + i, "Korting", null);
                api = GmailSyncTest.api(GmailSyncTest.host());
                while (run().more) { /* first sync */ }
                signature();
                rules();
                away();
            } finally {
                fake.close();
            }
        });
    }

    static void signature() {
        T.eq("", call("GET", "/api/state", null).get("signature"), "no signature at first");
        T.eq("Groeten,\nRene", call("PUT", "/api/signature", Json.obj("signature", "Groeten,\r\nRene \n\n")).get("signature"), "signature saved, tidy end");
        T.eq(400L, call("PUT", "/api/signature", Json.obj("signature", "x".repeat(2001))).get("_status"), "too long");
        T.eq("Groeten,\nRene", call("GET", "/api/state", null).get("signature"), "kept");
    }

    static Map<String, Object> cond(String field, String pattern) { return Json.obj("field", field, "pattern", pattern); }

    static String rule(Object... kv) {
        Map<String, Object> r = call("POST", "/api/rules", Json.obj(kv));
        T.eq(true, r.get("ok"), "rule saved: " + r);
        return Json.str(r, "id");
    }

    static void rules() {
        T.eq(400L, call("POST", "/api/rules", Json.obj("conditions", Json.list(cond("from", " ")), "folder", "trash")).get("_status"), "a rule without a condition would hit all mail: refused");
        T.eq(400L, call("POST", "/api/rules", Json.obj("conditions", Json.list(cond("from", "x")))).get("_status"), "a rule must do something");
        T.eq(400L, call("POST", "/api/rules", Json.obj("conditions", Json.list(cond("from", "x")), "label", "\\Sent")).get("_status"), "no system labels");
        String shop = rule("conditions", Json.list(cond("from", "WINKEL.nl"), cond("subject", "aanbieding")), "folder", "archive", "label", "Reclame", "read", true);
        rule("conditions", Json.list(cond("body", "geheim woord")), "star", true, "folder", "trash");
        rule("conditions", Json.list(cond("attachment", "")), "label", "Met bijlage");
        rule("conditions", Json.list(cond("subject", "gewonnen")), "folder", "spam");
        T.eq(0L, api.store.pendingOps(), "existing mail is left alone unless asked");

        GmailFake.Msg ad = mail("Winkel <info@winkel.nl>", ME, "Nieuwe aanbieding", "Korting", null);
        GmailFake.Msg order = mail("Winkel <info@winkel.nl>", ME, "Je bestelling", "Onderweg", null);
        GmailFake.Msg text = mail("Iemand <a@example.org>", ME, "Hoi", "x ".repeat(3000) + "en dan het Geheim Woord", null);
        GmailFake.Msg won = mail("Prins <p@example.org>", ME, "U heeft gewonnen", "geld", null);
        GmailFake.Msg file = fake.add("From: b@example.org\nTo: " + ME + "\nSubject: Factuur\nMessage-ID: <f@example.org>\nMIME-Version: 1.0\nContent-Type: multipart/mixed; boundary=b\n\n--b\nContent-Type: text/plain\n\nZie bijlage\n"
                + "--b\nContent-Type: application/pdf; name=\"f.pdf\"\nContent-Disposition: attachment; filename=\"f.pdf\"\nContent-Transfer-Encoding: base64\n\nQUJD\n--b--\n", System.currentTimeMillis(), "\\Inbox");
        GmailSync.Result r = run();
        T.check(!ad.labels.contains("\\Inbox") && ad.labels.contains("Reclame") && ad.flags.contains("\\Seen"), "archived, labelled and read in Gmail in the same run: " + ad.labels);
        T.check(!here(ad).labels.contains("\\Inbox") && here(ad).labels.contains("Reclame") && here(ad).seen, "and on the phone");
        T.check(order.labels.contains("\\Inbox") && !order.labels.contains("Reclame"), "all conditions must match");
        T.eq("trash", text.loc, "word deep in the text → trash");
        T.check(text.flags.contains("\\Flagged"), "star set before moving");
        T.eq("trash", here(text).box, "phone agrees, message still there");
        T.eq("spam", won.loc, "to spam");
        T.eq("spam", here(won).box, "phone: spam");
        T.check(file.labels.contains("Met bijlage") && !text.labels.contains("Met bijlage"), "attachment condition");
        T.eq(GmailStore.COMPLETE, here(file).body, "normal download still complete");
        T.eq(2, r.fresh.size(), "no notification for what a rule put away: " + r.fresh.size());
        T.eq(0L, api.store.pendingOps(), "nothing left");
        T.eq(0, api.store.arrivals().size(), "all looked at");

        // back in the inbox by hand: a rule does not run twice
        fake.change(ad, () -> ad.labels.add("\\Inbox"));
        run();
        T.check(ad.labels.contains("\\Inbox"), "a rule looks at a message once");

        // on what is in the inbox now, and editing
        Map<String, Object> ed = call("POST", "/api/rules", Json.obj("id", shop, "conditions", Json.list(cond("from", "winkel.nl")), "folder", "archive", "existing", true));
        T.eq(5L, ed.get("changed"), "three old ones, the order and the one put back");
        run();
        T.check(!order.labels.contains("\\Inbox"), "existing mail archived in Gmail too");
        T.eq(4, Json.asList(Json.parse(api.handle("GET", "/api/rules", null).body)).size(), "edited, not added");
        T.eq(404L, call("POST", "/api/rules", Json.obj("id", "weg", "conditions", Json.list(cond("from", "x")), "folder", "trash")).get("_status"), "unknown rule");
        call("POST", "/api/rules/delete", Json.obj("id", shop));
        GmailFake.Msg after = mail("Winkel <info@winkel.nl>", ME, "Nog een aanbieding", "Korting", null);
        run();
        T.check(after.labels.contains("\\Inbox"), "deleted rule no longer runs");
    }

    static void away() {
        long now = System.currentTimeMillis();
        T.eq(400L, call("PUT", "/api/away", Json.obj("on", true, "from", now - DAY, "until", now + DAY, "text", " ")).get("_status"), "needs a text");
        T.eq(400L, call("PUT", "/api/away", Json.obj("on", true, "from", now - 2 * DAY, "until", now - DAY, "text", "x")).get("_status"), "end must be in the future");
        mail("Anna <anna@example.org>", ME, "Voor de vakantie", "x", checked("example.org"));
        run();
        T.eq(0, fake.sent.size(), "off: nobody gets an answer");
        call("PUT", "/api/away", Json.obj("on", true, "from", now + DAY, "until", now + 3 * DAY, "text", "Ik ben weg."));
        mail("Anna <anna@example.org>", ME, "Nog niet weg", "x", checked("example.org"));
        run();
        T.eq(0, fake.sent.size(), "not before the first day");
        T.eq(true, Json.map(call("PUT", "/api/away", Json.obj("on", true, "from", now - DAY, "until", now + 3 * DAY, "text", "Ik ben weg.")), "away").get("active"), "active");

        mail("Anna <anna@example.org>", "Rene <renetest+werk@googlemail.com>", "Afspraak", "Kun je morgen?", checked("example.org"));
        run();
        T.eq(1, fake.sent.size(), "answer sent in the same run");
        Mime.Message m = Mime.parse(fake.sent.get(0));
        T.eq("anna@example.org", m.to.get(0).email, "to the sender");
        T.eq("Automatisch antwoord: Afspraak", m.subject, "subject");
        T.eq("auto-replied", m.headers.get("Auto-Submitted"), "says it is automatic");
        T.check(m.inReplyTo != null && m.textPart().text().trim().equals("Ik ben weg."), "in the thread, with the text");
        mail("Anna <anna@example.org>", ME, "Nog iets", "x", checked("example.org"));
        run();
        T.eq(1, fake.sent.size(), "once a week per sender");

        mail("Nep <nep@bank.nl>", ME, "Zonder controle", "x", null);
        mail("Nep <nep@bank.nl>", ME, "Afgekeurd", "x", checked("bank.nl").replace("dmarc=pass", "dmarc=fail"));
        mail("Nep <nep@bank.nl>", ME, "Ander domein", "x", checked("boef.nl"));
        mail("Nep <nep@bank.nl>", ME, "Zelf verzonnen", "x", "Authentication-Results: mx.google.com; dmarc=fail header.from=bank.nl\n" + checked("bank.nl"));
        mail("Nep <nep@bank.nl>", ME, "Andere server", "x", checked("bank.nl").replace("mx.google.com", "mx.boef.nl"));
        mail("Lijst <iemand@club.nl>", ME, "Lijst", "x", checked("club.nl") + "List-Id: <club.nl>\n");
        mail("Robot <robot@club.nl>", ME, "Automatisch", "x", checked("club.nl") + "Auto-Submitted: auto-replied\n");
        mail("Bulk <bulk@club.nl>", ME, "Bulk", "x", checked("club.nl") + "Precedence: bulk\n");
        mail("Winkel <no-reply@club.nl>", ME, "Bestelling", "x", checked("club.nl"));
        mail("Bcc <bcc@club.nl>", "anderen@club.nl", "Niet aan mij", "x", checked("club.nl"));
        mail("Ik <" + ME + ">", ME, "Aan mezelf", "x", checked("gmail.com"));
        mail("Prins <prins@club.nl>", ME, "Je hebt gewonnen", "x", checked("club.nl"));
        run();
        T.eq(1, fake.sent.size(), "no answer to unproven, automatic, bulk, own or spam mail");

        mail("Klein <k@klein.nl>", ME, "Geen DMARC", "x", "Authentication-Results: mx.google.com; spf=pass (google.com: x) smtp.mailfrom=k@klein.nl\n");
        run();
        T.eq(2, fake.sent.size(), "domain without DMARC but with SPF for the same domain");
        fake.add("From: laat@club.nl\nTo: " + ME + "\nSubject: Oud\nMessage-ID: <oud@club.nl>\n" + checked("club.nl") + "\nx\n", now - 3 * DAY, "\\Inbox");
        run();
        T.eq(2, fake.sent.size(), "nothing for mail the phone only saw days later");
        for (int i = 0; i < 60; i++) mail("P" + i + " <p" + i + "@druk.nl>", ME, "Druk " + i, "x", checked("druk.nl"));
        run();
        T.eq(50, fake.sent.size(), "at most 50 a day");
        T.eq(false, Json.map(call("PUT", "/api/away", Json.obj("on", false)), "away").get("on"), "off");
        T.eq("Ik ben weg.", Json.str(Json.map(call("GET", "/api/state", null), "away"), "text"), "text kept for next time");
    }
}
