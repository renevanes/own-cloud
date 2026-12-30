package nl.eigencloud.core.kopie;

import java.io.DataInputStream;
import java.io.EOFException;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.security.GeneralSecurityException;
import java.util.Locale;
import java.util.zip.GZIPInputStream;

import javax.crypto.AEADBadTagException;
import javax.crypto.Cipher;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

import nl.eigencloud.core.Bytes;

/**
 * Leest wat de cloud in zijn back-up zet (DecryptStream in src/cluster/crypto.ts): {@code "EC1\n"} of, als de inhoud is ingepakt, {@code "EC2\n"}, dan
 * 8 willekeurige bytes, en daarna blokken van [lengte 4, hoogste bit = laatste blok][inhoud][controle 16] met AES-256-GCM.
 */
public final class Leesslot {
    private Leesslot() {}

    private static final int BLOK = 1024 * 1024, LAATSTE = 0x80000000;

    /** De sleutel past niet, of het bestand is beschadigd. Dat is van buiten niet te onderscheiden. */
    public static final class Dicht extends IOException {
        private static final long serialVersionUID = 1L;

        Dicht(String s) { super(s); }
    }

    /** De twee sleutels waarmee je de kopie leest: een voor de database en een voor de bestanden. */
    public static final class Sleutels {
        public final byte[] db, bestanden;

        public Sleutels(byte[] db, byte[] bestanden) {
            if (db == null || bestanden == null || db.length != 32 || bestanden.length != 32) throw new IllegalArgumentException("Deze sleutel klopt niet");
            this.db = db;
            this.bestanden = bestanden;
        }

        /** Waaraan je ziet of een kopie bij deze sleutels hoort, zonder ze te laten zien (slotVan in src/zekerheid/telefoonkopie.ts). */
        public String kenmerk() {
            try {
                java.security.MessageDigest h = java.security.MessageDigest.getInstance("SHA-256");
                h.update(Bytes.utf8("telefoonkopie-slot"));
                h.update(db);
                return Bytes.hex(h.digest(bestanden)).substring(0, 16);
            } catch (GeneralSecurityException e) {
                throw new IllegalStateException(e);
            }
        }
    }

    /** Zoals iemand hem overtypt van papier: spaties, hoofdletters, een O voor een 0 (netjes in src/zekerheid/terughalen.ts). */
    public static Sleutels uitHerstelsleutel(String getypt) {
        String s = getypt == null ? "" : getypt.replaceAll("[\\s-]", "").toLowerCase(Locale.ROOT).replace('o', '0').replace('i', '1').replace('l', '1');
        if (!s.matches("[0-9a-f]{64}")) throw new IllegalArgumentException("Dit is geen herstelsleutel. Hij bestaat uit 8 groepen van 8 tekens.");
        byte[] m = vanHex(s);
        return new Sleutels(afgeleid(m, "db"), afgeleid(m, "blobs"));
    }

    /** Zoals de cloud ze geeft bij het aanzetten (src/zekerheid/telefoonkopie.ts). */
    public static Sleutels vanCloud(String db, String bestanden) { return new Sleutels(vanHex(db), vanHex(bestanden)); }

    private static byte[] vanHex(String s) {
        if (s == null || !s.matches("[0-9a-f]{64}")) throw new IllegalArgumentException("Deze sleutel klopt niet");
        byte[] b = new byte[32];
        for (int i = 0; i < 32; i++) b[i] = (byte) Integer.parseInt(s.substring(2 * i, 2 * i + 2), 16);
        return b;
    }

    /** HKDF-SHA256 met zout "eigen-cloud" (deriveKey in src/cluster/crypto.ts). */
    private static byte[] afgeleid(byte[] master, String doel) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(Bytes.utf8("eigen-cloud"), "HmacSHA256"));
            byte[] prk = mac.doFinal(master);
            mac.init(new SecretKeySpec(prk, "HmacSHA256"));
            return mac.doFinal(Bytes.concat(Bytes.utf8(doel), new byte[] {1}));
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    /** Schrijft de leesbare inhoud naar {@code uit}. {@code gzip}: ook een "EC1" bevat ingepakte inhoud (een back-up van de database). Pas zonder fout is hij heel. */
    public static void lees(InputStream dicht, byte[] sleutel, boolean gzip, OutputStream uit) throws IOException {
        Blokken b = new Blokken(dicht, sleutel);
        InputStream in = gzip || b.klein ? new GZIPInputStream(b, 64 * 1024) : b;
        byte[] buf = new byte[64 * 1024];
        for (int n; (n = in.read(buf)) >= 0; ) uit.write(buf, 0, n);
        // Ingepakte inhoud kan klaar zijn voordat het laatste blok is nagekeken.
        while (b.read(buf) >= 0) if (gzip || b.klein) throw new Dicht("Dit bestand is beschadigd");
    }

    private static final class Blokken extends InputStream {
        private final DataInputStream in;
        private final SecretKeySpec sleutel;
        private final byte[] nonce = new byte[12];
        final boolean klein;
        private byte[] blok = new byte[0];
        private int pos, i;
        private boolean klaar;

        Blokken(InputStream dicht, byte[] sleutel) throws IOException {
            in = new DataInputStream(dicht);
            this.sleutel = new SecretKeySpec(sleutel, "AES");
            byte[] kop = new byte[4];
            try {
                in.readFully(kop);
                in.readFully(nonce, 0, 8);
            } catch (EOFException e) { throw new Dicht("Dit bestand is beschadigd"); }
            String s = Bytes.utf8(kop);
            if (!s.equals("EC1\n") && !s.equals("EC2\n")) throw new Dicht("Dit is geen versleuteld bestand van Eigen Cloud");
            klein = s.equals("EC2\n");
        }

        /** Het volgende blok; false als dit het laatste was. */
        private boolean vul() throws IOException {
            while (pos >= blok.length) {
                if (klaar) return false;
                try {
                    int kop = in.readInt(), len = kop & ~LAATSTE;
                    boolean laatste = (kop & LAATSTE) != 0;
                    if (len > BLOK) throw new Dicht("Dit bestand is beschadigd");
                    byte[] ct = new byte[len + 16];
                    in.readFully(ct);
                    nonce[8] = (byte) (i >>> 24); nonce[9] = (byte) (i >>> 16); nonce[10] = (byte) (i >>> 8); nonce[11] = (byte) i;
                    i++;
                    Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
                    c.init(Cipher.DECRYPT_MODE, sleutel, new GCMParameterSpec(128, nonce));
                    c.updateAAD(new byte[] {(byte) ((laatste ? 1 : 0) + (klein ? 2 : 0))});
                    blok = c.doFinal(ct);
                    pos = 0;
                    if (laatste) {
                        klaar = true;
                        if (in.read() >= 0) throw new Dicht("Dit bestand is beschadigd");
                    }
                } catch (EOFException e) {
                    throw new Dicht("Dit bestand is niet heel");
                } catch (AEADBadTagException e) {
                    throw new Dicht("De sleutel past niet op deze kopie, of het bestand is beschadigd");
                } catch (GeneralSecurityException e) {
                    throw new IOException("Openen lukt niet op deze telefoon: " + e.getMessage(), e);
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

        @Override public void close() throws IOException { in.close(); }
    }
}
