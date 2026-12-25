package nl.eigencloud.app;

import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.OperationCanceledException;
import android.os.ParcelFileDescriptor;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.provider.DocumentsContract.Root;
import android.provider.DocumentsProvider;
import android.webkit.MimeTypeMap;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Je cloud als bewaarplek voor andere apps. Kiest een app (zoals René Tools) een map voor zijn back-up, dan staat Eigen Cloud in de
 * lijst van Android. De app schrijft gewoon bestanden; die komen eerst op de telefoon en gaan daarna naar de cloud
 * ({@link BewaarplekWerk}). Zo werkt het ook zonder verbinding, en ziet de app een half bestand nooit als klaar.
 *
 * Een app ziet alleen de map die jij hem zelf geeft, en alleen als je dit hebt aangezet. Elke telefoon heeft een eigen map; op een
 * nieuwe telefoon kun je ook de map van je oude kiezen om iets terug te halen.
 */
public final class Bewaarplek extends DocumentsProvider {
    static final String AUTORITEIT = "nl.eigencloud.app.bewaarplek";
    private static final String BASIS = "eigencloud", MAP = "m:", BESTAND = "b:";
    /** Zoveel blijft er op de telefoon altijd vrij. */
    private static final long RUIMTE = 500L * 1024 * 1024;
    private static final String[] ROOT = {Root.COLUMN_ROOT_ID, Root.COLUMN_DOCUMENT_ID, Root.COLUMN_TITLE, Root.COLUMN_SUMMARY, Root.COLUMN_FLAGS, Root.COLUMN_ICON, Root.COLUMN_MIME_TYPES};
    private static final String[] DOC = {Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED, Document.COLUMN_FLAGS};

    /** Waar nu in geschreven wordt: het nummer van het bestand, en hoe vaak. */
    private static final Map<Long, Integer> BEZIG = new HashMap<>();
    private static final Set<String> KLAD = new HashSet<>();
    private static Handler sluiter;

    static Set<String> klad() { synchronized (BEZIG) { return new HashSet<>(KLAD); } }

    private static synchronized Handler sluiter() {
        if (sluiter == null) {
            HandlerThread t = new HandlerThread("eigen-bewaarplek");
            t.start();
            sluiter = new Handler(t.getLooper());
        }
        return sluiter;
    }

    static Uri mapUri(String pad) { return DocumentsContract.buildDocumentUri(AUTORITEIT, MAP + pad); }

    static void veranderd(Context c, String map) { c.getContentResolver().notifyChange(DocumentsContract.buildChildDocumentsUri(AUTORITEIT, MAP + map), null); }

    static void rootsVeranderd(Context c) { c.getContentResolver().notifyChange(DocumentsContract.buildRootsUri(AUTORITEIT), null); }

    @Override
    public boolean onCreate() { return true; }

    private BewaarplekLijst lijst() throws FileNotFoundException {
        if (!BewaarplekWerk.aan(hier())) throw new FileNotFoundException(Taal.t(hier(), "Zet Eigen Cloud als bewaarplek eerst aan in de app"));
        return BewaarplekLijst.van(hier());
    }

    /** De cloud waar deze bewaarplek bij hoort, ook als je een andere open hebt. */
    private Context hier() { return BewaarplekWerk.plek(getContext()); }

    @Override
    public Cursor queryRoots(String[] projection) {
        MatrixCursor k = new MatrixCursor(projection != null ? projection : ROOT);
        k.setNotificationUri(getContext().getContentResolver(), DocumentsContract.buildRootsUri(AUTORITEIT));
        if (!BewaarplekWerk.aan(hier())) return k;
        k.newRow().add(Root.COLUMN_ROOT_ID, BASIS).add(Root.COLUMN_DOCUMENT_ID, MAP).add(Root.COLUMN_TITLE, "Eigen Cloud")
                .add(Root.COLUMN_SUMMARY, Taal.t(hier(), "Back-ups van andere apps")).add(Root.COLUMN_ICON, R.mipmap.ic_launcher)
                .add(Root.COLUMN_FLAGS, Root.FLAG_SUPPORTS_CREATE | Root.FLAG_SUPPORTS_IS_CHILD).add(Root.COLUMN_MIME_TYPES, "*/*");
        return k;
    }

    private static void rijMap(MatrixCursor k, String pad) {
        int diep = BewaarplekRegels.diepte(pad), kan = 0;
        // In de bovenste lijst staan de telefoons. Een app hoort in één telefoon, dus die lijst zelf is niet te kiezen.
        if (diep == 0) kan = Document.FLAG_DIR_BLOCKS_OPEN_DOCUMENT_TREE;
        else if (diep < BewaarplekRegels.DIEP - 1) kan = Document.FLAG_DIR_SUPPORTS_CREATE;
        if (diep > 1) kan |= Document.FLAG_SUPPORTS_DELETE | Document.FLAG_SUPPORTS_RENAME | Document.FLAG_SUPPORTS_MOVE;
        k.newRow().add(Document.COLUMN_DOCUMENT_ID, MAP + pad).add(Document.COLUMN_DISPLAY_NAME, diep == 0 ? "Eigen Cloud" : BewaarplekRegels.laatste(pad))
                .add(Document.COLUMN_MIME_TYPE, Document.MIME_TYPE_DIR).add(Document.COLUMN_FLAGS, kan);
    }

    private static void rijDoc(MatrixCursor k, BewaarplekLijst.Doc d) {
        k.newRow().add(Document.COLUMN_DOCUMENT_ID, BESTAND + d.id).add(Document.COLUMN_DISPLAY_NAME, d.naam).add(Document.COLUMN_MIME_TYPE, soort(d.naam))
                .add(Document.COLUMN_SIZE, d.grootte).add(Document.COLUMN_LAST_MODIFIED, d.gewijzigd)
                .add(Document.COLUMN_FLAGS, Document.FLAG_SUPPORTS_WRITE | Document.FLAG_SUPPORTS_DELETE | Document.FLAG_SUPPORTS_RENAME | Document.FLAG_SUPPORTS_MOVE);
    }

    private static String soort(String naam) {
        int i = naam.lastIndexOf('.');
        String m = i < 0 ? null : MimeTypeMap.getSingleton().getMimeTypeFromExtension(naam.substring(i + 1).toLowerCase(Locale.ROOT));
        return m != null ? m : "application/octet-stream";
    }

    private BewaarplekLijst.Doc doc(String id) throws FileNotFoundException {
        BewaarplekLijst.Doc d = null;
        try { if (id.startsWith(BESTAND)) d = lijst().doc(Long.parseLong(id.substring(2))); } catch (NumberFormatException e) { /* bestaat niet */ }
        if (d == null) throw new FileNotFoundException(Taal.t(hier(), "Dit bestand bestaat niet meer"));
        return d;
    }

    private String map(String id) throws FileNotFoundException {
        String pad = id.startsWith(MAP) ? id.substring(2) : null;
        if (pad == null || !lijst().mapBestaat(pad)) throw new FileNotFoundException(Taal.t(hier(), "Deze map bestaat niet meer"));
        return pad;
    }

    @Override
    public Cursor queryDocument(String id, String[] projection) throws FileNotFoundException {
        MatrixCursor k = new MatrixCursor(projection != null ? projection : DOC);
        if (id.startsWith(MAP)) rijMap(k, map(id));
        else { wacht(doc(id).id, 10_000); rijDoc(k, doc(id)); }
        return k;
    }

    @Override
    public Cursor queryChildDocuments(String id, String[] projection, String volgorde) throws FileNotFoundException {
        Context c = hier();
        String pad = map(id);
        BewaarplekLijst l = lijst();
        for (BewaarplekLijst.Doc d : l.in(pad)) wacht(d.id, 1500); // net dichtgedaan: de grootte klopt dan meteen
        boolean laden = BewaarplekWerk.verversAlsNodig(c);
        String fout = laden || BewaarplekWerk.opgehaald(c) ? null : Prefs.str(c, BewaarplekWerk.FOUT);
        MatrixCursor k = new MatrixCursor(projection != null ? projection : DOC) {
            @Override public Bundle getExtras() {
                Bundle b = new Bundle();
                b.putBoolean(DocumentsContract.EXTRA_LOADING, laden);
                if (fout != null) b.putString(DocumentsContract.EXTRA_ERROR, Taal.t(c, fout));
                return b;
            }
        };
        for (String m : BewaarplekRegels.kinderen(l.mappen(), pad)) rijMap(k, BewaarplekRegels.samen(pad, m));
        for (BewaarplekLijst.Doc d : l.in(pad)) rijDoc(k, d);
        k.setNotificationUri(c.getContentResolver(), DocumentsContract.buildChildDocumentsUri(AUTORITEIT, id));
        return k;
    }

    @Override
    public String getDocumentType(String id) throws FileNotFoundException { return id.startsWith(MAP) ? Document.MIME_TYPE_DIR : soort(doc(id).naam); }

    @Override
    public boolean isChildDocument(String ouder, String id) {
        try {
            if (!ouder.startsWith(MAP)) return false;
            return BewaarplekRegels.onder(ouder.substring(2), id.startsWith(MAP) ? id.substring(2) : doc(id).pad());
        } catch (FileNotFoundException e) { return false; }
    }

    @Override
    public String createDocument(String ouder, String mime, String naam) throws FileNotFoundException {
        String in = map(ouder), n = BewaarplekRegels.naam(naam);
        int diep = BewaarplekRegels.diepte(in);
        boolean dir = Document.MIME_TYPE_DIR.equals(mime);
        if (diep == 0 || diep >= BewaarplekRegels.DIEP - (dir ? 2 : 1)) throw new FileNotFoundException(Taal.t(hier(), "Hier kan niets bij"));
        String id = dir ? MAP + lijst().maakMap(in, n) : BESTAND + lijst().maak(in, n);
        veranderd(hier(), in);
        return id;
    }

    @Override
    public String renameDocument(String id, String naam) throws FileNotFoundException {
        String n = BewaarplekRegels.naam(naam);
        if (id.startsWith(MAP)) { String pad = map(id); return verzetMap(pad, BewaarplekRegels.ouder(pad), n); }
        BewaarplekLijst.Doc d = doc(id);
        wacht(d.id, 10_000);
        // Een app hernoemt pas als hij klaar is met schrijven. Kwam er niets aan (deze app werd net bijgewerkt), dan moet hij dat weten.
        if (doc(id).stand == BewaarplekLijst.LEEG) throw new FileNotFoundException(Taal.t(hier(), "Het bewaren werd onderbroken. Probeer het nog eens."));
        lijst().verplaats(d.id, d.map, n);
        gewijzigd(d.map);
        return null; // zelfde nummer
    }

    @Override
    public String moveDocument(String id, String van, String naar) throws FileNotFoundException {
        String doel = map(naar);
        if (doel.isEmpty()) throw new FileNotFoundException(Taal.t(hier(), "Hier kan niets bij"));
        if (id.startsWith(MAP)) return verzetMap(map(id), doel, BewaarplekRegels.laatste(id.substring(2)));
        BewaarplekLijst.Doc d = doc(id);
        wacht(d.id, 10_000);
        lijst().verplaats(d.id, doel, d.naam);
        gewijzigd(d.map);
        gewijzigd(doel);
        return id;
    }

    private String verzetMap(String pad, String in, String naam) throws FileNotFoundException {
        if (BewaarplekRegels.diepte(pad) < 2 || in.equals(pad) || BewaarplekRegels.onder(pad, in)) throw new FileNotFoundException(Taal.t(hier(), "Deze map kan niet verplaatst worden"));
        String nieuw = lijst().verplaatsMap(pad, in, naam);
        gewijzigd(BewaarplekRegels.ouder(pad));
        gewijzigd(in);
        return MAP + nieuw;
    }

    @Override
    public void deleteDocument(String id) throws FileNotFoundException {
        String in;
        if (id.startsWith(MAP)) {
            String pad = map(id);
            in = BewaarplekRegels.ouder(pad);
            if (in.isEmpty()) throw new FileNotFoundException(Taal.t(hier(), "Een hele telefoon wis je in de app van Eigen Cloud"));
            lijst().verwijderMap(pad);
        } else {
            BewaarplekLijst.Doc d = doc(id);
            in = d.map;
            lijst().verwijder(d);
        }
        revokeDocumentPermission(id);
        gewijzigd(in);
    }

    private void gewijzigd(String map) {
        veranderd(hier(), map);
        BewaarplekWerk.plan(hier());
    }

    /** Sluiten hoort Android ons net iets later dan de app zelf. Wie meteen daarna kijkt of leest, krijgt zo toch het nieuwe. */
    private static void wacht(long id, long ms) {
        long tot = System.currentTimeMillis() + ms;
        synchronized (BEZIG) {
            while (BEZIG.containsKey(id)) {
                long rest = tot - System.currentTimeMillis();
                if (rest <= 0) return;
                try { BEZIG.wait(rest); } catch (InterruptedException e) { Thread.currentThread().interrupt(); return; }
            }
        }
    }

    @Override
    public ParcelFileDescriptor openDocument(String id, String mode, CancellationSignal stop) throws FileNotFoundException {
        BewaarplekLijst.Doc d = doc(id);
        BewaarplekLijst l = lijst();
        if ("r".equals(mode)) {
            wacht(d.id, 10_000);
            return ParcelFileDescriptor.open(inhoud(l, doc(id), stop), ParcelFileDescriptor.MODE_READ_ONLY);
        }
        // Schrijven gaat naar een klad. Pas als de app netjes klaar is, komt dat in de plaats van wat er stond.
        String naam = "klad-" + UUID.randomUUID();
        File klad = l.bestand(naam);
        if (klad.getParentFile().getUsableSpace() < RUIMTE) throw new FileNotFoundException(Taal.t(hier(), "Je telefoon heeft te weinig ruimte vrij"));
        synchronized (BEZIG) { BEZIG.merge(d.id, 1, Integer::sum); KLAD.add(naam); }
        try {
            if ((mode.startsWith("rw") || mode.contains("a")) && !mode.contains("t") && d.stand != BewaarplekLijst.LEEG) kopieer(inhoud(l, d, stop), klad);
            return ParcelFileDescriptor.open(klad, ParcelFileDescriptor.parseMode(mode) | ParcelFileDescriptor.MODE_CREATE, sluiter(), fout -> {
                try {
                    if (fout == null && BewaarplekWerk.aan(hier())) l.geschreven(d.id, klad); else klad.delete();
                } catch (RuntimeException e) {
                    klad.delete();
                } finally { klaar(d.id, naam); }
                gewijzigd(d.map);
            });
        } catch (IOException | RuntimeException e) {
            klad.delete();
            klaar(d.id, naam);
            if (e instanceof FileNotFoundException) throw (FileNotFoundException) e;
            throw nietGevonden(e);
        }
    }

    private static void klaar(long id, String naam) {
        synchronized (BEZIG) {
            BEZIG.computeIfPresent(id, (k, n) -> n > 1 ? n - 1 : null);
            KLAD.remove(naam);
            BEZIG.notifyAll();
        }
    }

    private static FileNotFoundException nietGevonden(Exception e) {
        FileNotFoundException f = new FileNotFoundException(e.getMessage());
        f.initCause(e);
        return f;
    }

    /** De inhoud op deze telefoon: wat nog wacht, wat hier nog lag, of nu opgehaald uit de cloud. */
    private File inhoud(BewaarplekLijst l, BewaarplekLijst.Doc d, CancellationSignal stop) throws FileNotFoundException {
        if (d.stand == BewaarplekLijst.WACHT && l.bestand(d.cloud).exists()) return l.bestand(d.cloud);
        try {
            if (d.stand == BewaarplekLijst.LEEG) {
                File leeg = new File(BewaarplekWerk.tussen(hier()), "leeg");
                new FileOutputStream(leeg).close();
                return leeg;
            }
            return BewaarplekWerk.haal(hier(), d, () -> stop != null && stop.isCanceled());
        } catch (IOException e) {
            if (stop != null && stop.isCanceled()) throw new OperationCanceledException();
            throw nietGevonden(e);
        }
    }

    private static void kopieer(File van, File naar) throws IOException {
        try (InputStream in = new FileInputStream(van); OutputStream uit = new FileOutputStream(naar)) {
            byte[] buf = new byte[256 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) uit.write(buf, 0, n);
        }
    }

    /** De map van deze telefoon, zoals "Google Pixel 8". */
    static String telefoon() {
        String m = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER, model = Build.MODEL == null ? "" : Build.MODEL;
        if (model.toLowerCase(Locale.ROOT).startsWith(m.toLowerCase(Locale.ROOT))) m = "";
        String s = (m.isEmpty() ? "" : m.substring(0, 1).toUpperCase(Locale.ROOT) + m.substring(1) + " ") + model;
        return BewaarplekRegels.naam(s.trim());
    }
}
