package nl.rene.kern;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Properties;
import java.util.UUID;

/** Complete, onveranderlijke interfaceversies; één atomair vervangen verwijzing kiest de actieve versie. */
public final class WebUpdateStore {
    public static final long MAX_FILE = 30_000_000L;
    public final File root;
    private Snapshot cached;

    public static final class Snapshot {
        public final File dir;
        public final int code, nativeLevel;
        public final String name;
        public final String htmlHash, startHash;
        Snapshot(File dir, int code, String name, int nativeLevel, String htmlHash, String startHash) {
            this.dir = dir; this.code = code; this.name = name; this.nativeLevel = nativeLevel;
            this.htmlHash = htmlHash; this.startHash = startHash;
        }
        public File html() { return new File(dir, "index.html"); }
        public File start() { return new File(dir, "start.html"); }
        public String readHtml() throws Exception { return verified(html(), htmlHash); }
        public String readStart() throws Exception { return startHash.isEmpty() ? null : verified(start(), startHash); }
        private static String verified(File file, String expected) throws Exception {
            byte[] data = bytes(file, MAX_FILE);
            if (!hash(data).equals(expected)) throw new IOException("De interfaceversie is beschadigd");
            return new String(data, StandardCharsets.UTF_8);
        }
    }

    public WebUpdateStore(File root) { this.root = root; }

    public synchronized Snapshot current() {
        if (cached != null) return cached;
        String[] ids = pointers();
        for (String id : ids) {
            Snapshot candidate = read(id);
            if (candidate != null) { cached = candidate; return candidate; }
        }
        return null; // een onvolledige versie nooit laden; de aanroeper valt terug op de gebundelde interface
    }
    public synchronized Snapshot refresh() { cached = null; alle = null; return current(); }

    /** Alle complete versies waar de verwijzing naar wijst (actief eerst), één keer gelezen tot de volgende wissel. */
    private java.util.List<Snapshot> alle;
    private java.util.List<Snapshot> alle() {
        if (alle == null) {
            java.util.List<Snapshot> l = new java.util.ArrayList<>();
            for (String id : pointers()) { Snapshot s = read(id); if (s != null) l.add(s); }
            alle = l;
        }
        return alle;
    }

    /** De actieve versie, maar nooit een versie uit zonder (afgekeurd door de startbewaking): dan de vorige volledige versie, of null. */
    public synchronized Snapshot current(java.util.Set<Integer> zonder) {
        if (zonder == null || zonder.isEmpty()) return current();
        if (cached != null && !zonder.contains(cached.code)) return cached;
        for (Snapshot s : alle()) if (!zonder.contains(s.code)) return s;
        return null;
    }

    /** Klaarzetten heeft geen invloed op de actieve versie, ook niet als het proces hierna stopt. */
    public synchronized Snapshot stage(int code, String name, int nativeLevel, byte[] html, byte[] start) throws Exception {
        if (code <= 0 || nativeLevel < 0 || name == null || !name.matches("\\d{1,4}(\\.\\d{1,4}){0,3}"))
            throw new IOException("Ongeldige interfaceversie");
        if (html == null || html.length == 0 || html.length > MAX_FILE || (start != null && start.length > MAX_FILE))
            throw new IOException("Interfacebestand is te groot of leeg");
        if (!root.isDirectory() && !root.mkdirs()) throw new IOException("Updatemap maken lukt niet");
        File dir = new File(root, "versie-" + UUID.randomUUID());
        if (!dir.mkdir()) throw new IOException("Versiemap maken lukt niet");
        try {
            write(new File(dir, "index.html"), html);
            if (start != null) write(new File(dir, "start.html"), start);
            Properties p = new Properties();
            p.setProperty("code", String.valueOf(code)); p.setProperty("name", name);
            p.setProperty("native", String.valueOf(nativeLevel));
            p.setProperty("html", hash(html)); p.setProperty("start", start == null ? "" : hash(start));
            try (FileOutputStream out = new FileOutputStream(new File(dir, "versie.properties"))) {
                p.store(out, "Tools interface"); out.getFD().sync();
            }
            return new Snapshot(dir, code, name, nativeLevel, p.getProperty("html"), p.getProperty("start"));
        } catch (Exception | Error e) { erase(dir); throw e; }
    }

    /** Code, naam en beide bestanden wisselen samen. De vorige volledige versie blijft voor herstel bestaan. */
    public synchronized void activate(Snapshot next) throws Exception { activate(next, null); }

    /** Als vorige versie blijft de nieuwste bewaard die niet in zonder staat: een afgekeurde versie is geen herstelkopie. */
    public synchronized void activate(Snapshot next, java.util.Set<Integer> zonder) throws Exception {
        Snapshot checked = read(next.dir.getName());
        if (checked == null || !next.dir.getCanonicalFile().equals(checked.dir.getCanonicalFile()))
            throw new IOException("De interfaceversie is niet compleet");
        refresh(); // een inmiddels onleesbare gecachte versie is geen bruikbare herstelkopie
        Snapshot previous = current(zonder);
        String refs = next.dir.getName() + "\n" + (previous == null ? "" : previous.dir.getName()) + "\n";
        File tmp = new File(root, "actief.tmp");
        write(tmp, refs.getBytes(StandardCharsets.UTF_8));
        if (!tmp.renameTo(new File(root, "actief"))) throw new IOException("Activeren van de interface lukt niet");
        cached = checked; alle = null;
        File[] dirs = root.listFiles();
        if (dirs != null) for (File dir : dirs) {
            if (dir.isDirectory() && validId(dir.getName()) && !dir.equals(next.dir)
                    && (previous == null || !dir.equals(previous.dir))) erase(dir);
        }
    }

    private String[] pointers() {
        try { return text(new File(root, "actief"), 256).split("\n"); }
        catch (Exception e) { return new String[0]; }
    }

    private static boolean validId(String id) { return id != null && id.matches("versie-[0-9a-f-]{36}"); }

    private Snapshot read(String id) {
        if (!validId(id)) return null;
        try {
            File dir = new File(root, id);
            Properties p = new Properties();
            try (java.io.StringReader reader = new java.io.StringReader(text(new File(dir, "versie.properties"), 4096))) { p.load(reader); }
            int code = Integer.parseInt(p.getProperty("code")), nativeLevel = Integer.parseInt(p.getProperty("native"));
            String name = p.getProperty("name"), startHash = p.getProperty("start", "");
            if (code <= 0 || nativeLevel < 0 || name == null || !name.matches("\\d{1,4}(\\.\\d{1,4}){0,3}")) return null;
            if (!p.getProperty("html", "").equals(hash(bytes(new File(dir, "index.html"), MAX_FILE)))) return null;
            if (!startHash.isEmpty() && !startHash.equals(hash(bytes(new File(dir, "start.html"), MAX_FILE)))) return null;
            if (startHash.isEmpty() && new File(dir, "start.html").exists()) return null;
            return new Snapshot(dir, code, name, nativeLevel, p.getProperty("html"), startHash);
        } catch (Exception e) { return null; }
    }

    public static String text(File f, long max) throws IOException { return new String(bytes(f, max), StandardCharsets.UTF_8); }
    private static byte[] bytes(File f, long max) throws IOException {
        if (!f.isFile() || f.length() > max) throw new IOException("Bestand ontbreekt of is te groot");
        try (FileInputStream in = new FileInputStream(f); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] b = new byte[16384]; long size = 0; int n;
            while ((n = in.read(b)) != -1) { size += n; if (size > max) throw new IOException("Bestand is te groot"); out.write(b, 0, n); }
            return out.toByteArray();
        }
    }
    private static void write(File f, byte[] bytes) throws IOException {
        try (FileOutputStream out = new FileOutputStream(f)) { out.write(bytes); out.getFD().sync(); }
    }
    private static String hash(byte[] bytes) throws Exception {
        byte[] hash = MessageDigest.getInstance("SHA-256").digest(bytes);
        StringBuilder s = new StringBuilder();
        for (byte b : hash) s.append(String.format(java.util.Locale.ROOT, "%02x", b));
        return s.toString();
    }
    private static void erase(File file) {
        File[] children = file.listFiles();
        if (children != null) for (File child : children) erase(child);
        file.delete();
    }
}
