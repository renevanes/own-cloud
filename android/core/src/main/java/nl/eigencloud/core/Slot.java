package nl.eigencloud.core;

import java.io.ByteArrayInputStream;
import java.io.DataInputStream;
import java.io.EOFException;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;
import java.security.GeneralSecurityException;
import java.util.Arrays;

import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Het eigen slot van de app voor wat nog leesbaar op de telefoon stond: kopieën van foto's, de lijst van
 * Gmail-berichten en de reservekopie van de agenda. AES-256-GCM, dezelfde sleutel van 32 bytes.
 *
 * <p>Kleine teksten: {@code slot:} plus base64 van {@code [0x01][nonce 12][inhoud][controle 16]}, met de naam
 * als extra gegevens. Waarden die in een vraag terugkomen (labels, Message-ID) krijgen {@code vast:} en een
 * nonce uit de inhoud, zodat dezelfde tekst dezelfde code geeft.
 *
 * <p>Bestanden: het formaat van de back-up ({@code EC1\n}, blokken van 1 MB), zodat een video in stukken open
 * kan. Wat een oudere app nog zonder slot bewaarde, lezen we ook; {@link #zetOm} zet het daarna om. Breekt
 * dat af, dan blijft het oude staan tot het nieuwe is nagekeken.
 */
public final class Slot {
    private static final int BLOK = 1024 * 1024, LAATSTE = 0x80000000;
    private static final byte[] MAGIE = Bytes.utf8("EC1\n");
    private static final String SLOT = "slot:", VAST = "vast:";

    private final byte[] key;
    private final SecretKeySpec aes;

    public Slot(byte[] key) {
        if (key == null || key.length != 32) throw new IllegalArgumentException("Deze sleutel klopt niet");
        this.key = key.clone();
        this.aes = new SecretKeySpec(this.key, "AES");
    }

    /** Versleutelt {@code waarde} voor {@code naam}; null blijft null. */
    public String dicht(String naam, String waarde) {
        if (waarde == null) return null;
        return SLOT + Bytes.base64(EigenCrypto.seal(key, Bytes.utf8(waarde), naam == null ? "" : naam));
    }

    /**
     * Opent wat {@link #dicht} gaf. Wat nog zonder slot is (een oudere app) komt ongewijzigd terug. Een
     * beschadigde of vreemde waarde geeft null.
     */
    public String open(String naam, String waarde) {
        if (waarde == null || !waarde.startsWith(SLOT)) return waarde;
        try {
            return Bytes.utf8(EigenCrypto.open(key, Bytes.fromBase64(waarde.substring(SLOT.length())), naam == null ? "" : naam));
        } catch (RuntimeException e) {
            return null;
        }
    }

    public boolean isDicht(String waarde) { return waarde != null && (waarde.startsWith(SLOT) || waarde.startsWith(VAST)); }

    /** Zelfde tekst, zelfde code: voor labels en adressen die in een vraag worden teruggezocht. */
    public String dichtVast(String naam, String waarde) {
        if (waarde == null) return null;
        String aad = naam == null ? "" : naam;
        byte[] nonce = Arrays.copyOf(Bytes.hmacSha256(key, "vast:" + aad + ":" + waarde), 12);
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, aes, new GCMParameterSpec(128, nonce));
            if (!aad.isEmpty()) c.updateAAD(Bytes.utf8(aad));
            return VAST + Bytes.base64(Bytes.concat(nonce, c.doFinal(Bytes.utf8(waarde))));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("Versleutelen mislukt: " + e.getMessage(), e);
        }
    }

    public String openVast(String naam, String waarde) {
        if (waarde == null || !waarde.startsWith(VAST)) return waarde;
        try {
            byte[] all = Bytes.fromBase64(waarde.substring(VAST.length()));
            if (all.length < 12 + 16) return null;
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, aes, new GCMParameterSpec(128, all, 0, 12));
            String aad = naam == null ? "" : naam;
            if (!aad.isEmpty()) c.updateAAD(Bytes.utf8(aad));
            return Bytes.utf8(c.doFinal(all, 12, all.length - 12));
        } catch (GeneralSecurityException | RuntimeException e) {
            return null;
        }
    }

    public void schrijf(File f, byte[] data) throws IOException {
        schrijf(f, new ByteArrayInputStream(data == null ? new byte[0] : data));
    }

    /** Schrijft versleuteld naar {@code f} (eerst een tijdelijk bestand, daarna omzetten). */
    public void schrijf(File f, InputStream in) throws IOException {
        File dir = f.getParentFile();
        if (dir != null) dir.mkdirs();
        File tmp = new File(f.getPath() + ".slot");
        try (OutputStream out = new FileOutputStream(tmp)) {
            schrijf(in, out);
        } catch (IOException e) {
            tmp.delete();
            throw e;
        }
        zetOpPlek(tmp, f, "Bewaren lukt niet");
    }

    private static void zetOpPlek(File tmp, File f, String fout) throws IOException {
        try {
            Files.move(tmp.toPath(), f.toPath(), StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException e) {
            tmp.delete();
            throw new IOException(fout);
        }
    }

    public void schrijf(InputStream in, OutputStream out) throws IOException {
        byte[] base = Bytes.random(8);
        out.write(MAGIE);
        out.write(base);
        byte[] buf = new byte[BLOK];
        int n = leesBlok(in, buf);
        int i = 0;
        for (;;) {
            byte[] volgende = new byte[BLOK];
            int m = n < BLOK ? 0 : leesBlok(in, volgende);
            boolean laatste = m == 0;
            blokDicht(out, base, i++, buf, n, laatste);
            if (laatste) return;
            buf = volgende;
            n = m;
        }
    }

    public byte[] lees(File f) throws IOException {
        try (InputStream in = open(f)) { return Bytes.readAll(in); }
    }

    /** Leesbare inhoud. Een bestand zonder slot komt zoals het is. */
    public InputStream open(File f) throws IOException {
        if (!f.isFile()) throw new IOException("Dit bestand bestaat niet meer");
        FileInputStream raw = new FileInputStream(f);
        try {
            byte[] kop = leesN(raw, 4);
            if (kop.length == 4 && Arrays.equals(kop, MAGIE)) return new Blokken(raw, key);
            raw.close();
            return new FileInputStream(f);
        } catch (IOException e) {
            raw.close();
            throw e;
        }
    }

    public boolean isBestandDicht(File f) {
        if (f == null || !f.isFile() || f.length() < 4) return false;
        try (InputStream in = new FileInputStream(f)) {
            byte[] kop = leesN(in, 4);
            return kop.length == 4 && Arrays.equals(kop, MAGIE);
        } catch (IOException e) {
            return false;
        }
    }

    /** Leesbare lengte, voor Content-Length en Range. */
    public long lengte(File f) throws IOException {
        if (!isBestandDicht(f)) return f.length();
        try (DataInputStream in = new DataInputStream(new FileInputStream(f))) {
            in.skipBytes(12);
            long n = 0;
            for (;;) {
                int kop = in.readInt();
                int len = kop & ~LAATSTE;
                if (len > BLOK) throw new IOException("Dit bestand is beschadigd");
                n += len;
                long skip = len + 16L;
                while (skip > 0) {
                    long s = in.skip(skip);
                    if (s <= 0) throw new IOException("Dit bestand is niet heel");
                    skip -= s;
                }
                if ((kop & LAATSTE) != 0) return n;
            }
        } catch (EOFException e) {
            throw new IOException("Dit bestand is niet heel");
        }
    }

    /**
     * Zet een leesbaar bestand om. Het oude blijft tot het nieuwe open is en dezelfde inhoud heeft.
     * Al op slot: niets. Onderbroken: de volgende keer verder.
     */
    public void zetOm(File f) throws IOException {
        if (f == null || !f.isFile() || isBestandDicht(f)) {
            File tmp = f == null ? null : new File(f.getPath() + ".slot");
            if (tmp != null) tmp.delete();
            return;
        }
        File tmp = new File(f.getPath() + ".slot");
        try (InputStream in = new FileInputStream(f); OutputStream out = new FileOutputStream(tmp)) {
            schrijf(in, out);
        } catch (IOException e) {
            tmp.delete();
            throw e;
        }
        if (!zelfdeInhoud(f, tmp)) {
            tmp.delete();
            throw new IOException("Omzetten is niet nagekeken");
        }
        zetOpPlek(tmp, f, "Omzetten lukt niet");
    }

    /** Het oude bestand en de nieuwe kopie hebben dezelfde leesbare inhoud. */
    private boolean zelfdeInhoud(File oud, File nieuw) throws IOException {
        try (InputStream a = new FileInputStream(oud); InputStream b = openRaw(nieuw)) {
            byte[] x = new byte[8192], y = new byte[8192];
            for (;;) {
                int n = leesBlok(a, x), m = leesBlok(b, y);
                if (n != m) return false;
                if (n == 0) return true;
                for (int i = 0; i < n; i++) if (x[i] != y[i]) return false;
                if (n < x.length) return true;
            }
        }
    }

    /** Alle bestanden in {@code dir} (en mappen eronder), behalve namen die {@code slaOver} noemt. */
    public void zetOmMap(File dir, String... slaOver) throws IOException {
        File[] fs = dir == null ? null : dir.listFiles();
        if (fs == null) return;
        for (File f : fs) {
            if (f.isDirectory()) { zetOmMap(f, slaOver); continue; }
            String n = f.getName();
            if (n.endsWith(".slot") || n.endsWith(".deel") || n.endsWith(".tmp")) continue;
            boolean skip = false;
            if (slaOver != null) for (String s : slaOver) if (n.equals(s)) { skip = true; break; }
            if (!skip) zetOm(f);
        }
    }

    private InputStream openRaw(File f) throws IOException {
        FileInputStream raw = new FileInputStream(f);
        byte[] kop = leesN(raw, 4);
        if (kop.length == 4 && Arrays.equals(kop, MAGIE)) return new Blokken(raw, key);
        raw.close();
        throw new IOException("Dit is geen versleuteld bestand");
    }

    private void blokDicht(OutputStream out, byte[] base, int i, byte[] buf, int n, boolean laatste) throws IOException {
        byte[] nonce = new byte[12];
        System.arraycopy(base, 0, nonce, 0, 8);
        nonce[8] = (byte) (i >>> 24); nonce[9] = (byte) (i >>> 16); nonce[10] = (byte) (i >>> 8); nonce[11] = (byte) i;
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.ENCRYPT_MODE, aes, new GCMParameterSpec(128, nonce));
            c.updateAAD(new byte[] {(byte) (laatste ? 1 : 0)});
            byte[] ct = c.doFinal(buf, 0, n);
            int kop = n | (laatste ? LAATSTE : 0);
            out.write(kop >>> 24); out.write(kop >>> 16); out.write(kop >>> 8); out.write(kop);
            out.write(ct);
        } catch (GeneralSecurityException e) {
            throw new IOException("Versleutelen mislukt: " + e.getMessage(), e);
        }
    }

    /** Leest hooguit {@code n} bytes; minder alleen aan het eind. {@code readNBytes} zit niet in Android 8. */
    private static byte[] leesN(InputStream in, int n) throws IOException {
        byte[] b = new byte[n];
        int got = 0;
        while (got < n) {
            int r = in.read(b, got, n - got);
            if (r < 0) break;
            got += r;
        }
        return got == n ? b : Arrays.copyOf(b, got);
    }

    private static int leesBlok(InputStream in, byte[] buf) throws IOException {
        int n = 0;
        while (n < buf.length) {
            int r = in.read(buf, n, buf.length - n);
            if (r < 0) break;
            n += r;
        }
        return n;
    }

    /** Leest EC1-blokken; {@code raw} heeft de magie al gelezen. */
    private static final class Blokken extends FilterInputStream {
        private final DataInputStream in;
        private final SecretKeySpec sleutel;
        private final byte[] nonce = new byte[12];
        private byte[] blok = new byte[0];
        private int pos, i;
        private boolean klaar;

        Blokken(FileInputStream raw, byte[] key) throws IOException {
            super(raw);
            in = new DataInputStream(raw);
            this.sleutel = new SecretKeySpec(key, "AES");
            try { in.readFully(nonce, 0, 8); } catch (EOFException e) { throw new IOException("Dit bestand is beschadigd"); }
        }

        private boolean vul() throws IOException {
            while (pos >= blok.length) {
                if (klaar) return false;
                try {
                    int kop = in.readInt(), len = kop & ~LAATSTE;
                    boolean laatste = (kop & LAATSTE) != 0;
                    if (len > BLOK) throw new IOException("Dit bestand is beschadigd");
                    byte[] ct = new byte[len + 16];
                    in.readFully(ct);
                    nonce[8] = (byte) (i >>> 24); nonce[9] = (byte) (i >>> 16); nonce[10] = (byte) (i >>> 8); nonce[11] = (byte) i;
                    i++;
                    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
                    c.init(Cipher.DECRYPT_MODE, sleutel, new GCMParameterSpec(128, nonce));
                    c.updateAAD(new byte[] {(byte) (laatste ? 1 : 0)});
                    blok = c.doFinal(ct);
                    pos = 0;
                    if (laatste) {
                        klaar = true;
                        if (in.read() >= 0) throw new IOException("Dit bestand is beschadigd");
                    }
                } catch (EOFException e) {
                    throw new IOException("Dit bestand is niet heel");
                } catch (AEADBadTagException e) {
                    throw new IOException("De sleutel past niet, of het bestand is beschadigd");
                } catch (GeneralSecurityException e) {
                    throw new IOException("Openen lukt niet: " + e.getMessage(), e);
                }
            }
            return true;
        }

        @Override public int read() throws IOException { return vul() ? blok[pos++] & 0xff : -1; }

        @Override public int read(byte[] b, int off, int len) throws IOException {
            if (len == 0) return 0;
            if (!vul()) return -1;
            int n = Math.min(len, blok.length - pos);
            System.arraycopy(blok, pos, b, off, n);
            pos += n;
            return n;
        }

        @Override public int available() { return blok.length - pos; }

        @Override public long skip(long n) throws IOException {
            long left = n;
            byte[] buf = new byte[8192];
            while (left > 0) {
                int r = read(buf, 0, (int) Math.min(buf.length, left));
                if (r < 0) break;
                left -= r;
            }
            return n - left;
        }
    }
}
