package nl.eigencloud.core;

import java.io.File;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/** Het slot voor teksten en bestanden op de telefoon: heen en terug, oude bestanden, omzetten. */
public class SlotTest {
    public static void main(String[] args) {
        T.main("SlotTest", () -> {
            byte[] key = new byte[32];
            for (int i = 0; i < 32; i++) key[i] = (byte) i;
            Slot s = new Slot(key);
            T.eq(null, s.dicht("a", null), "null blijft null");
            String dicht = s.dicht("onderwerp", "Hallo");
            T.check(dicht.startsWith("slot:"), "voorvoegsel");
            T.check(!dicht.contains("Hallo"), "niet leesbaar");
            T.eq("Hallo", s.open("onderwerp", dicht), "weer open");
            T.eq(null, s.open("ander", dicht), "andere naam gaat niet open");
            T.eq("Hallo", s.open("onderwerp", "Hallo"), "oude tekst zonder slot");
            String vast = s.dichtVast("lbl", "\\Inbox");
            T.eq(vast, s.dichtVast("lbl", "\\Inbox"), "zelfde label, zelfde code");
            T.check(!vast.equals(s.dichtVast("lbl", "\\Sent")), "ander label, andere code");
            T.eq("\\Inbox", s.openVast("lbl", vast), "label weer open");
            T.eq("\\Inbox", s.openVast("lbl", "\\Inbox"), "oud label zonder slot");

            File dir = Files.createTempDirectory("slot-proef").toFile();
            try {
                File f = new File(dir, "a.bin");
                byte[] data = "foto-inhoud-en-meer".getBytes(StandardCharsets.UTF_8);
                s.schrijf(f, data);
                T.check(s.isBestandDicht(f), "bestand op slot");
                T.check(!new String(Files.readAllBytes(f.toPath()), StandardCharsets.ISO_8859_1).contains("foto-inhoud"), "schijf onleesbaar");
                T.eq((long) data.length, s.lengte(f), "lengte");
                T.eq("foto-inhoud-en-meer", new String(s.lees(f), StandardCharsets.UTF_8), "bestand weer open");
                try (InputStream in = s.open(f)) {
                    T.eq(5L, in.skip(5), "stuk overslaan");
                    byte[] rest = in.readNBytes(6);
                    T.eq("inhoud", new String(rest, StandardCharsets.UTF_8), "na overslaan");
                }

                File oud = new File(dir, "oud.ics");
                Files.write(oud.toPath(), "BEGIN:VCALENDAR".getBytes(StandardCharsets.UTF_8));
                T.check(!s.isBestandDicht(oud), "oud bestand open");
                T.eq("BEGIN:VCALENDAR", new String(s.lees(oud), StandardCharsets.UTF_8), "oud bestand lezen");
                s.zetOm(oud);
                T.check(s.isBestandDicht(oud), "oud bestand omgezet");
                T.eq("BEGIN:VCALENDAR", new String(s.lees(oud), StandardCharsets.UTF_8), "na omzetten");
                s.zetOm(oud);
                T.eq("BEGIN:VCALENDAR", new String(s.lees(oud), StandardCharsets.UTF_8), "nog een keer omzetten");

                byte[] groot = new byte[1024 * 1024 + 100];
                for (int i = 0; i < groot.length; i++) groot[i] = (byte) (i * 31);
                File g = new File(dir, "groot");
                s.schrijf(g, groot);
                T.eq((long) groot.length, s.lengte(g), "twee blokken");
                T.check(java.util.Arrays.equals(groot, s.lees(g)), "groot bestand heel");

                File leeg = new File(dir, "leeg");
                s.schrijf(leeg, new byte[0]);
                T.eq(0L, s.lengte(leeg), "leeg bestand");
                T.eq(0, s.lees(leeg).length, "leeg open");
            } finally {
                File[] fs = dir.listFiles();
                if (fs != null) for (File x : fs) x.delete();
                dir.delete();
            }
        });
    }
}
