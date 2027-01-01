package nl.eigencloud.core;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.List;

import nl.eigencloud.core.gmail.GmailStore;

/** De kopie van Gmail op slot: lijst, zoeken, bestanden, en omzetten van wat er al stond. */
public class GmailSlotTest {
    public static void main(String[] args) {
        T.main("GmailSlotTest", GmailSlotTest::run);
    }

    static void run() throws Exception {
        File root = Files.createTempDirectory("gmail-slot").toFile();
        GmailNodeSql db = new GmailNodeSql(new File(root, "gmail.db"));
        try {
            byte[] key = new byte[32];
            java.util.Arrays.fill(key, (byte) 3);
            Slot slot = new Slot(key);
            File dir = new File(root, "store");
            GmailStore open = new GmailStore(db, dir);
            GmailStore.Msg m = new GmailStore.Msg();
            m.id = "abc123";
            m.thr = "thr1";
            m.date = 1_700_000_000_000L;
            m.fromName = "Ada";
            m.fromAddr = "ada@example.com";
            m.to = "rene@example.com";
            m.subject = "Geheim onderwerp";
            m.snippet = "Hallo daar";
            m.box = GmailStore.ALL;
            m.msgId = "<x@example.com>";
            m.labels.add("\\Inbox");
            open.save(m);
            open.saveParts(m.id, List.of(deel("1", "tekst van het bericht")), null);
            T.eq("Geheim onderwerp", open.get(m.id).subject, "open bewaren");

            GmailStore s = new GmailStore(db, dir, slot);
            GmailStore.Msg g = s.get(m.id);
            T.eq("Geheim onderwerp", g.subject, "na omzetten nog te lezen");
            T.eq("Ada", g.fromName, "afzender");
            T.check(g.labels.contains("\\Inbox"), "label");
            T.eq("tekst van het bericht", new String(s.readPart(m.id, "1"), StandardCharsets.UTF_8), "inhoud");
            File part = s.partFile(m.id, "1");
            T.check(slot.isBestandDicht(part), "bestand op slot");
            T.check(!new String(Files.readAllBytes(part.toPath()), StandardCharsets.ISO_8859_1).contains("tekst van het bericht"), "schijf onleesbaar");
            List<Object[]> raw = db.query("SELECT subject FROM msg WHERE id = ?", m.id);
            T.check(String.valueOf(raw.get(0)[0]).startsWith("slot:"), "onderwerp in de database op slot");
            T.eq(1, s.list("inbox", 0, null, 10, null).size(), "inbox");
            T.eq(1, s.list(null, 0, null, 10, "geheim").size(), "zoeken");
            T.eq(0, s.list(null, 0, null, 10, "bestaatniet").size(), "zoeken zonder treffer");
            T.eq(m.id, s.byMessageId("<x@example.com>").id, "Message-ID");

            GmailStore.Msg n = new GmailStore.Msg();
            n.id = "nieuw1";
            n.thr = "thr2";
            n.date = m.date + 1;
            n.subject = "Nieuw";
            n.fromAddr = "b@example.com";
            n.box = GmailStore.ALL;
            n.labels.add("\\Inbox");
            s.save(n);
            T.eq("Nieuw", s.get("nieuw1").subject, "nieuw bericht");
            T.eq(2, s.list("inbox", 0, null, 10, null).size(), "twee in inbox");
        } finally {
            db.close();
            deleteTree(root);
        }
    }

    static nl.eigencloud.core.gmail.Mime.Part deel(String section, String text) {
        nl.eigencloud.core.gmail.Mime.Part p = new nl.eigencloud.core.gmail.Mime.Part();
        p.section = section;
        p.type = "text/plain";
        p.data = text.getBytes(StandardCharsets.UTF_8);
        p.size = p.data.length;
        return p;
    }

    static void deleteTree(File f) {
        File[] fs = f.listFiles();
        if (fs != null) for (File x : fs) deleteTree(x);
        f.delete();
    }
}
