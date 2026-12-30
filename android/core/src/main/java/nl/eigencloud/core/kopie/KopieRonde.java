package nl.eigencloud.core.kopie;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Eén ronde van de kopie op deze telefoon: vraagt de cloud wat er hoort te staan, haalt op wat er nog niet is en ruimt op wat niet meer hoort. Zonder
 * Android-klassen, zodat dezelfde code in de proeven tegen een echte cloud draait (test/telefoonkopie.test.ts).
 *
 * Alles blijft versleuteld zoals het in de back-up staat; deze klasse heeft geen sleutel. De indeling is die van de kopie thuis, dus met de herstelsleutel
 * is hij ook op een computer terug te halen. Stopt een ronde halverwege, dan gaat de volgende verder waar hij was.
 *
 * De kopie is er voor als het met je cloud misgaat, dus hij gelooft de cloud niet blind. Wat er al staat wordt niet zomaar vervangen of weggegooid, en is
 * er ineens veel weg, dan gebeurt er niets tot de eigenaar zegt dat het klopt.
 */
public final class KopieRonde {
    /** Zoveel ruimte blijft er altijd vrij: een volle telefoon werkt slecht. */
    public static final long OVER = 1_000_000_000L;
    /**
     * Zo lang blijft een bestand staan dat niet meer in de back-up staat. Gooit iemand die de cloud overnam alles weg, dan gaat dat dus niet meteen mee
     * naar je telefoon.
     */
    public static final long WACHT_MS = 30L * 86_400_000L;
    /** Zover terug kun je met de database: een week en een maand. */
    private static final long[] TERUG_MS = {7L * 86_400_000L, WACHT_MS};
    /** Zo oud mag de oudste worden als er te weinig ruimte is voor alles ertussen. */
    private static final long OUDST_MS = 35L * 86_400_000L;
    /** Zijn er ineens zoveel bestanden weg, en is dat zo'n deel van de kopie, dan vraagt hij het eerst. Ook als de database ineens meer dan de helft kleiner is. */
    private static final int VEEL = 50, VEEL_PROCENT = 30;
    private static final long KLEINE_DATABASE = 1_000_000L;
    private static final int TEGELIJK = 4;
    /** De delen die je kunt kiezen, met hun map. Wat nergens onder valt, hoort bij "bestanden". Dezelfde indeling als deelVan in telefoonkopie.ts. */
    private static final String[][] DELEN = {{"bijlagen", "mail/attachments"}, {"mail", "mail"}, {"klein", "photos/thumbs"}, {"fotos", "photos"}, {"bestanden", ""}};
    private static final Pattern SNAP = Pattern.compile("db/snapshots/\\d+-\\d+-(\\d+)\\.snap");
    private static final Pattern EINDE = Pattern.compile("einde (\\d{1,9}) (\\d{1,9}) (\\d{1,18})");
    private static final Pattern REGEL = Pattern.compile("(\\d{1,15}) (.{1,900})");

    /** De cloud. */
    public interface Bron {
        /** Per regel de grootte en de naam. De laatste regel is "einde", het aantal, en hoeveel bestanden en bytes er niet bij pasten. {@code max} in bytes, altijd meer dan 0. */
        InputStream lijst(String delen, long max) throws IOException;

        /** De inhoud, of null als dit bestand er niet meer is. Een {@link Later} als het nu niet op te halen is. */
        InputStream bestand(String naam) throws IOException;

        /** Bij welke sleutels de laatste lijst hoort, of null als de cloud dat niet zei. */
        default String slot() { return null; }
    }

    /** De telefoon. */
    public interface Toestel {
        long nu();

        long vrij();

        /** Moet hij ophouden (van de lader, geen wifi meer, of Android vindt het genoeg)? */
        boolean stop();

        /** Hoe ver hij is, hooguit een keer per seconde. */
        void voortgang(int bestanden, int totaal, long bytes, long totaalBytes);
    }

    /** Dit ene bestand gaat nu niet (het staat bijvoorbeeld in een archief); de rest wel. */
    public static final class Later extends IOException {
        private static final long serialVersionUID = 1L;

        public Later(String s) { super(s); }
    }

    public static final class Uitslag {
        /** Wat de cloud weg liet omdat het niet past. */
        public int rest;
        public long restBytes;
        /** Alles wat er hoort te staan, staat er. */
        public boolean klaar;
        /** Te weinig ruimte op de telefoon. */
        public boolean vol;
        /** Er is ineens veel weg uit de cloud: er is niets gewijzigd tot de eigenaar zegt dat het klopt. */
        public boolean veel;
        /** De cloud heeft andere sleutels dan deze kopie. Samen in één map zouden ze niet te openen zijn, dus er is niets gewijzigd. */
        public boolean anderSlot;
        /** Bij welke sleutels de lijst hoort, zoals de cloud het zei. */
        public String slot;
        /** Tijdstip van de back-up waarvan alles er staat; 0 als het nog niet zover is. */
        public long heel;
        public int bestanden, totaal, opgehaald, gemist;
        public long bytes, totaalBytes;
        /** Waarom het stopte, of null. */
        public IOException fout;
    }

    private static final class Ding {
        final String naam;
        final long maat;

        Ding(String naam, long maat) { this.naam = naam; this.maat = maat; }
    }

    private final File map, kopie, bezig;
    private final Bron bron;
    private final Toestel toestel;
    private long laatst;

    /** {@code map}: de eigen map van deze ene cloud. */
    public KopieRonde(File map, Bron bron, Toestel toestel) {
        this.map = map;
        this.kopie = kopieIn(map);
        this.bezig = new File(map, "bezig");
        this.bron = bron;
        this.toestel = toestel;
    }

    public static File kopieIn(File map) { return new File(map, "kopie"); }

    /**
     * {@code delen}: wat je koos, zoals "bijlagen,bestanden". {@code max}: zoveel bytes mag de kopie hooguit nemen; 0 = zoveel als er past. {@code slot}: bij
     * welke sleutels de kopie hoort, of null als dat nog niet bekend is. {@code akkoord}: de eigenaar zei dat het klopt als er veel weg is.
     */
    public Uitslag draai(String delen, long max, String slot, boolean akkoord) throws IOException {
        weg(bezig); // een half opgehaald bestand van de vorige keer
        maak(kopie);
        maak(bezig);
        Uitslag u = new Uitslag();
        zonder(delen); // je koos zelf om dit niet meer mee te nemen
        Map<String, Long> eerder = vergeten();
        long er = maat(kopie), kan = er + toestel.vrij() - OVER, ruimte = Math.max(1, max > 0 ? Math.min(kan, max) : kan);
        File lijst = new File(bezig, "lijst");
        try (InputStream in = bron.lijst(delen, ruimte)) { schrijf(in, lijst); }
        u.slot = bron.slot();
        if (slot != null && u.slot != null && !slot.equals(u.slot)) {
            u.anderSlot = true;
            weg(bezig);
            return u;
        }
        List<Ding> halen = new ArrayList<>();
        Map<String, Long> anders = new HashMap<>();
        long[] horen = vergelijk(lijst, halen, eerder, anders, u);
        if (!akkoord && veelWeg(horen, eerder, halen)) {
            u.veel = true;
            weg(bezig);
            return u;
        }
        if (u.totaalBytes > ruimte) { // zelfs het minste past niet: dan blijft staan wat er staat
            u.vol = true;
            weg(bezig);
            return u;
        }
        long nodig = 0;
        for (Ding d : halen) nodig += d.maat;
        maakRuimte(horen, er + nodig - ruimte);
        String snap = haal(halen, u);
        if (u.fout == null && !u.vol && !toestel.stop()) {
            // Een enkel bestand dat nu niet op te halen is, houdt de rest niet tegen: dezelfde speling als bij de kopie thuis.
            u.klaar = u.gemist * 100L <= u.totaal;
            if (u.klaar && snap != null) u.heel = tijd(snap);
            if (u.klaar) {
                ruimOp(horen, anders);
                maakRuimte(horen, maat(kopie) - ruimte);
            }
        }
        weg(bezig);
        return u;
    }

    /** Gooit de delen weg die je niet (meer) wilt. */
    private void zonder(String delen) {
        List<String> wil = Arrays.asList(delen.split(","));
        File blobs = new File(kopie, "blobs");
        for (String[] d : DELEN) {
            if (wil.contains(d[0]) || d[0].equals("klein") && wil.contains("fotos")) continue;
            File m = d[1].isEmpty() ? blobs : new File(blobs, d[1]);
            File[] l = m.listFiles();
            // Wat een eigen deel heeft binnen deze map, blijft hier buiten.
            if (l != null) for (File x : l) if (!eigen(d[1].isEmpty() ? x.getName() : d[1] + "/" + x.getName())) weg(x);
        }
    }

    private static boolean eigen(String pad) {
        for (String[] d : DELEN) if (d[1].equals(pad)) return true;
        return false;
    }

    /** Leest de lijst en zet in {@code halen} wat er nog niet staat. Geeft van elke naam een getal terug, gesorteerd: zo past een lijst van honderdduizenden in het geheugen. */
    private long[] vergelijk(File lijst, List<Ding> halen, Map<String, Long> eerder, Map<String, Long> anders, Uitslag u) throws IOException {
        long[] horen = new long[1024];
        int n = 0;
        long nu = toestel.nu();
        boolean heel = false;
        try (BufferedReader r = new BufferedReader(new InputStreamReader(new FileInputStream(lijst), StandardCharsets.UTF_8), 64 * 1024)) {
            for (String s; (s = r.readLine()) != null; ) {
                Matcher e = EINDE.matcher(s);
                if (e.matches()) {
                    heel = Integer.parseInt(e.group(1)) == n;
                    u.rest = Integer.parseInt(e.group(2));
                    u.restBytes = Long.parseLong(e.group(3));
                    break;
                }
                Matcher m = REGEL.matcher(s);
                if (!m.matches() || !goed(m.group(2))) throw new IOException("De lijst van je cloud klopt niet");
                String naam = m.group(2);
                long maat = Long.parseLong(m.group(1));
                if (n == horen.length) horen = Arrays.copyOf(horen, n * 2);
                horen[n++] = getal(naam);
                u.totaal++;
                u.totaalBytes += maat;
                // Het overzicht van je servers verandert onder dezelfde naam, en is klein. De uitleg ook.
                long er = naam.equals("manifest.enc") ? 0 : new File(kopie, naam).length();
                if (er > 0 && er != maat && !naam.equals("LEESMIJ.txt")) {
                    // Een naam hoort bij één inhoud. Is die in de cloud toch anders, dan blijft een maand staan wat er stond.
                    Long sinds = eerder.get(naam);
                    if (sinds == null || sinds > nu) sinds = nu;
                    if (nu - sinds < WACHT_MS) { anders.put(naam, sinds); u.totaalBytes += er - maat; maat = er; }
                }
                if (er == maat && maat > 0) { u.bestanden++; u.bytes += maat; } else halen.add(new Ding(naam, maat));
                if ((n & 1023) == 0 && toestel.stop()) throw new IOException("Gestopt");
            }
        }
        if (!heel) throw new IOException("De lijst van je cloud kwam niet heel aan");
        horen = Arrays.copyOf(horen, n);
        Arrays.sort(horen);
        return horen;
    }

    /** Is er sinds de vorige ronde ineens veel weg? Wat al langer weg is telt niet mee: dat staat hier nog, en daar is niets nieuws aan. */
    private boolean veelWeg(long[] horen, Map<String, Long> eerder, List<Ding> halen) {
        int[] n = {0, 0};
        tel(new File(kopie, "blobs"), "blobs/", horen, eerder, n);
        if (n[1] >= VEEL && n[1] * 100L > (long) VEEL_PROCENT * n[0]) return true;
        List<String> db = opVolgorde();
        if (db.isEmpty() || halen.isEmpty() || !SNAP.matcher(halen.get(0).naam).matches()) return false;
        long was = new File(kopie, db.get(0)).length();
        return was > KLEINE_DATABASE && halen.get(0).maat < was / 2;
    }

    private static void tel(File m, String pad, long[] horen, Map<String, Long> eerder, int[] n) {
        File[] l = m.listFiles();
        if (l == null) return;
        for (File x : l) {
            String naam = pad + x.getName();
            if (x.isDirectory()) { tel(x, naam + "/", horen, eerder, n); continue; }
            n[0]++;
            if (Arrays.binarySearch(horen, getal(naam)) < 0 && !eerder.containsKey(naam)) n[1]++;
        }
    }

    /** Haalt alles op, met een paar tegelijk. De database gaat voor en komt alleen: daar staat je mail, agenda en contacten in. Geeft de naam van de nieuwste terug. */
    private String haal(List<Ding> halen, Uitslag u) {
        AtomicInteger volgende = new AtomicInteger(), gemist = new AtomicInteger(), achterElkaar = new AtomicInteger();
        AtomicLong onderweg = new AtomicLong();
        AtomicBoolean op = new AtomicBoolean();
        Runnable werk = () -> {
            for (int i; !op.get() && (i = volgende.getAndIncrement()) < halen.size(); ) {
                Ding d = halen.get(i);
                if (toestel.stop()) { op.set(true); return; }
                // Wat de anderen nu ophalen telt al mee.
                if (toestel.vrij() - onderweg.addAndGet(d.maat) < OVER) { onderweg.addAndGet(-d.maat); synchronized (u) { u.vol = true; } op.set(true); return; }
                try {
                    boolean er = een(d);
                    achterElkaar.set(0);
                    synchronized (u) {
                        u.opgehaald++;
                        if (er) { u.bestanden++; u.bytes += d.maat; } else { u.totaal--; u.totaalBytes -= d.maat; }
                        meld(u);
                    }
                } catch (Later e) {
                    gemist.incrementAndGet();
                } catch (IOException | RuntimeException e) {
                    gemist.incrementAndGet();
                    // Een los bestand kan mislukken; een paar achter elkaar is de verbinding.
                    if (toestel.stop() || achterElkaar.incrementAndGet() >= 2 * TEGELIJK) {
                        synchronized (u) { if (u.fout == null) u.fout = e instanceof IOException ? (IOException) e : new IOException(e); }
                        op.set(true);
                    }
                } finally {
                    onderweg.addAndGet(-d.maat);
                }
            }
        };
        // Eerst alleen de database.
        String snap = nieuwste();
        if (!halen.isEmpty() && SNAP.matcher(halen.get(0).naam).matches()) {
            Ding d = halen.get(0);
            volgende.set(1);
            if (toestel.vrij() - d.maat < OVER) { u.vol = true; return snap; }
            try {
                if (een(d)) { u.opgehaald++; u.bestanden++; u.bytes += d.maat; snap = nieuwste(); }
            } catch (IOException e) {
                u.fout = e;
                return snap;
            }
        }
        ExecutorService pool = Executors.newFixedThreadPool(TEGELIJK);
        for (int i = 0; i < TEGELIJK; i++) pool.execute(werk);
        pool.shutdown();
        try {
            while (!pool.awaitTermination(1, TimeUnit.SECONDS)) if (toestel.stop()) op.set(true);
        } catch (InterruptedException e) {
            op.set(true);
            pool.shutdownNow();
            Thread.currentThread().interrupt();
        }
        u.gemist = gemist.get();
        return snap;
    }

    /** Haalt één bestand op. Het komt pas op zijn plek als het helemaal binnen is. */
    private boolean een(Ding d) throws IOException {
        File doel = new File(kopie, d.naam), tijdelijk = File.createTempFile("deel", null, bezig);
        try (InputStream in = bron.bestand(d.naam)) {
            if (in == null) return false;
            long n = schrijf(in, tijdelijk);
            if (n != d.maat && !d.naam.equals("manifest.enc")) throw new IOException(d.naam + " kwam niet heel aan");
            maak(doel.getParentFile());
            if (!tijdelijk.renameTo(doel)) throw new IOException("Opslaan op je telefoon lukte niet");
            doel.setLastModified(toestel.nu()); // hoe oud iets is, zegt deze telefoon zelf; niet de cloud
            return true;
        } finally {
            tijdelijk.delete();
        }
    }

    private long schrijf(InputStream in, File naar) throws IOException {
        long n = 0;
        try (FileOutputStream uit = new FileOutputStream(naar)) {
            byte[] buf = new byte[64 * 1024];
            for (int k; (k = in.read(buf)) >= 0; n += k) {
                uit.write(buf, 0, k);
                if (toestel.stop()) throw new IOException("Gestopt");
            }
            uit.getFD().sync(); // valt de telefoon uit, dan staat er nooit een leeg bestand met de goede grootte
        }
        return n;
    }

    private void meld(Uitslag u) {
        long nu = toestel.nu();
        if (nu - laatst < 1000 && nu >= laatst) return;
        laatst = nu;
        toestel.voortgang(u.bestanden, u.totaal, u.bytes, u.totaalBytes);
    }

    // ───────── Opruimen ─────────

    /**
     * Alleen na een hele ronde. Van de database blijven er een paar staan, en een bestand gaat pas weg als het al een maand niet meer in de back-up staat.
     * {@code anders}: wat hier bleef staan terwijl de cloud iets anders heeft, en sinds wanneer.
     */
    private void ruimOp(long[] horen, Map<String, Long> anders) throws IOException {
        Map<String, Long> op = binnen();
        List<String> houd = houden(op);
        for (String s : op.keySet()) if (!houd.contains(s)) new File(kopie, s).delete();
        Map<String, Long> eerder = vergeten(), nu = new HashMap<>(anders);
        long tijd = toestel.nu();
        loop(new File(kopie, "blobs"), "blobs/", horen, eerder, nu, tijd);
        File nieuw = new File(bezig, "weg");
        try (FileOutputStream o = new FileOutputStream(nieuw); Writer w = new OutputStreamWriter(o, StandardCharsets.UTF_8)) {
            for (Map.Entry<String, Long> e : nu.entrySet()) w.write(e.getValue() + " " + e.getKey() + "\n");
        }
        nieuw.renameTo(new File(map, "weg.txt"));
    }

    /**
     * Past het nieuwe er anders niet bij, dan gaat eerst weg wat niet meer in de lijst staat, het langst vergeten het eerst, en daarna oudere back-ups van
     * de database. De nieuwste blijft altijd, en de oudste zo lang het kan: dan kun je nog ver terug.
     */
    private void maakRuimte(long[] horen, long teveel) throws IOException {
        if (teveel <= 0) return;
        Map<String, Long> oud = new HashMap<>();
        loop(new File(kopie, "blobs"), "blobs/", horen, vergeten(), oud, toestel.nu());
        List<String> l = new ArrayList<>(oud.keySet());
        l.sort((a, b) -> Long.compare(oud.get(a), oud.get(b)));
        Map<String, Long> op = binnen();
        List<String> db = opVolgorde();
        for (int i = 1; i < db.size() - 1; i++) l.add(db.get(i));
        if (db.size() > 1) {
            String oudste = db.get(db.size() - 1);
            // Te oud heb je er weinig aan, en dan begint het opnieuw met die van gisteren.
            if (toestel.nu() - op.get(oudste) > OUDST_MS) l.add(oud.size(), oudste); else l.add(oudste);
        }
        for (String naam : l) {
            if (teveel <= 0) return;
            File f = new File(kopie, naam);
            long n = f.length();
            if (f.delete()) teveel -= n;
        }
    }

    /** Welke bestanden er bij de vorige ronde al niet meer in de lijst stonden, en sinds wanneer. */
    private Map<String, Long> vergeten() throws IOException {
        Map<String, Long> uit = new HashMap<>();
        File f = new File(map, "weg.txt");
        if (f.exists()) try (BufferedReader r = new BufferedReader(new InputStreamReader(new FileInputStream(f), StandardCharsets.UTF_8))) {
            for (String s; (s = r.readLine()) != null; ) { Matcher m = REGEL.matcher(s); if (m.matches()) uit.put(m.group(2), Long.parseLong(m.group(1))); }
        }
        return uit;
    }

    private void loop(File m, String pad, long[] horen, Map<String, Long> eerder, Map<String, Long> nu, long tijd) {
        File[] l = m.listFiles();
        if (l == null) return;
        for (File x : l) {
            String naam = pad + x.getName();
            if (x.isDirectory()) { loop(x, naam + "/", horen, eerder, nu, tijd); continue; }
            if (Arrays.binarySearch(horen, getal(naam)) >= 0) continue;
            Long sinds = eerder.get(naam);
            if (sinds != null && tijd - sinds >= WACHT_MS) x.delete();
            else nu.put(naam, sinds == null || sinds > tijd ? tijd : sinds);
        }
    }

    /**
     * Welke back-ups van de database blijven: de nieuwste, een van ongeveer een week en een van ongeveer een maand eerder, en daartussen degenen die dat
     * straks worden. Zo kun je ook terug naar vóór een vergissing of een inbraak, zonder dat het elke dag groeit. Het zijn er hooguit vijf.
     *
     * {@code binnen}: elke naam, met wanneer hij hier binnenkwam. Niet de tijd in de naam: die zegt de cloud.
     */
    public static List<String> houden(Map<String, Long> binnen) {
        List<String> l = volgorde(binnen), uit = new ArrayList<>();
        if (l.isEmpty()) return uit;
        long nieuwst = binnen.get(l.get(0));
        uit.add(l.get(0));
        for (long ver : TERUG_MS) {
            String straks = null, al = null;
            for (String s : l.subList(1, l.size())) {
                if (nieuwst - binnen.get(s) < ver) straks = s; // de oudste die nog niet zover terug is
                else if (al == null) al = s; // de jongste die dat wel is
            }
            for (String s : new String[] {straks, al}) if (s != null && !uit.contains(s)) uit.add(s);
        }
        return uit;
    }

    /** Wat het laatst binnenkwam eerst. */
    private static List<String> volgorde(Map<String, Long> binnen) {
        List<String> l = new ArrayList<>(binnen.keySet());
        l.sort((a, b) -> { int v = Long.compare(binnen.get(b), binnen.get(a)); return v != 0 ? v : Long.compare(tijd(b), tijd(a)); });
        return l;
    }

    private List<String> opVolgorde() { return volgorde(binnen()); }

    /** De back-ups van de database die er staan, met wanneer ze binnenkwamen. */
    private Map<String, Long> binnen() {
        Map<String, Long> uit = new HashMap<>();
        for (String s : snapshots()) uit.put(s, new File(kopie, s).lastModified());
        return uit;
    }

    private List<String> snapshots() { return snapshots(map); }

    /** De back-ups van de database die er staan, de nieuwste eerst. */
    public static List<String> snapshots(File map) {
        List<String> uit = new ArrayList<>();
        String[] l = new File(kopieIn(map), "db/snapshots").list();
        if (l != null) for (String n : l) if (SNAP.matcher("db/snapshots/" + n).matches()) uit.add("db/snapshots/" + n);
        uit.sort((a, b) -> Long.compare(tijd(b), tijd(a)));
        return uit;
    }

    private String nieuwste() { List<String> l = snapshots(); return l.isEmpty() ? null : l.get(0); }

    public static long tijd(String snapshot) {
        Matcher m = SNAP.matcher(snapshot);
        return m.matches() ? Long.parseLong(m.group(1)) : 0;
    }

    /** Mag dit een bestand in de kopie worden? Een cloud die niet te vertrouwen is, mag nergens anders op je telefoon schrijven. */
    public static boolean goed(String naam) {
        if (naam.equals("LEESMIJ.txt") || naam.equals("manifest.enc") || SNAP.matcher(naam).matches()) return true;
        if (!naam.startsWith("blobs/")) return false;
        for (String deel : naam.split("/", -1)) {
            if (deel.isEmpty() || deel.equals(".") || deel.equals("..")) return false;
            for (int i = 0; i < deel.length(); i++) if (deel.charAt(i) < ' ' || deel.charAt(i) == '\\') return false;
        }
        return true;
    }

    /** Een getal van 64 bits bij een naam (FNV-1a). Twee namen met hetzelfde getal: dan blijft er hooguit een bestand te lang staan. */
    private static long getal(String s) {
        long h = 0xcbf29ce484222325L;
        for (int i = 0; i < s.length(); i++) { h ^= s.charAt(i); h *= 0x100000001b3L; }
        return h;
    }

    private static void maak(File m) throws IOException { if (!m.isDirectory() && !m.mkdirs() && !m.isDirectory()) throw new IOException("Opslaan op je telefoon lukte niet"); }

    /** Een map met alles erin weg. */
    public static void weg(File m) {
        File[] l = m.listFiles();
        if (l != null) for (File x : l) weg(x);
        m.delete();
    }

    /** Hoeveel bytes er in een map staan. */
    public static long maat(File m) {
        if (m.isFile()) return m.length();
        long n = 0;
        File[] l = m.listFiles();
        if (l != null) for (File x : l) n += maat(x);
        return n;
    }
}
