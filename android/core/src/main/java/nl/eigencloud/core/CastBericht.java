package nl.eigencloud.core;

import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Locale;

/**
 * Eén bericht van of naar een Chromecast (Cast v2): vier bytes lengte en dan een klein protobuf-bericht met tekst (JSON) erin. Velden:
 * 1 versie (0), 2 afzender, 3 ontvanger, 4 onderwerp, 5 soort (0 = tekst), 6 de tekst. Overgenomen uit René Tools (CastProto).
 */
final class CastBericht {
    static final int MAX = 64 * 1024; // groter stuurt een Chromecast niet

    final String van, naar, over, tekst;

    CastBericht(String van, String naar, String over, String tekst) { this.van = van; this.naar = naar; this.over = over; this.tekst = tekst; }

    void schrijf(OutputStream out) throws IOException {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        getal(b, 1 << 3); getal(b, 0);
        tekst(b, 2, van);
        tekst(b, 3, naar);
        tekst(b, 4, over);
        getal(b, 5 << 3); getal(b, 0);
        tekst(b, 6, tekst);
        byte[] d = b.toByteArray(), alles = new byte[4 + d.length];
        for (int i = 0; i < 4; i++) alles[i] = (byte) (d.length >>> (24 - 8 * i));
        System.arraycopy(d, 0, alles, 4, d.length);
        out.write(alles); // in één keer
        out.flush();
    }

    static CastBericht lees(InputStream in) throws IOException {
        DataInputStream d = new DataInputStream(in);
        int n = d.readInt();
        if (n < 0 || n > MAX) throw new IOException("Bericht te groot");
        byte[] b = new byte[n];
        d.readFully(b);
        String[] veld = {"", "", "", "", "", "", ""};
        int[] i = {0};
        while (i[0] < n) {
            long sleutel = getal(b, i);
            int nr = (int) (sleutel >>> 3), soort = (int) (sleutel & 7);
            if (soort == 0) getal(b, i);
            else if (soort == 2) {
                long lengte = getal(b, i);
                if (lengte < 0 || lengte > n - i[0]) throw new IOException("Kapot bericht");
                if (nr > 0 && nr < veld.length) veld[nr] = new String(b, i[0], (int) lengte, StandardCharsets.UTF_8);
                i[0] += (int) lengte;
            } else if (soort == 5) i[0] += 4;
            else if (soort == 1) i[0] += 8;
            else throw new IOException("Kapot bericht");
        }
        return new CastBericht(veld[2], veld[3], veld[4], veld[6]);
    }

    private static void tekst(ByteArrayOutputStream b, int nr, String s) {
        byte[] d = s.getBytes(StandardCharsets.UTF_8);
        getal(b, nr << 3 | 2);
        getal(b, d.length);
        b.write(d, 0, d.length);
    }

    private static void getal(ByteArrayOutputStream b, int v) {
        while ((v & ~0x7F) != 0) { b.write(v & 0x7F | 0x80); v >>>= 7; }
        b.write(v);
    }

    private static long getal(byte[] d, int[] i) throws IOException {
        long v = 0;
        for (int schuif = 0; schuif < 64; schuif += 7) {
            if (i[0] >= d.length) break;
            int x = d[i[0]++];
            v |= (long) (x & 0x7F) << schuif;
            if ((x & 0x80) == 0) return v;
        }
        throw new IOException("Kapot bericht");
    }

    /** Wat voor geluid het is; een Chromecast wil dat vooraf weten. */
    static String soort(String url) {
        String u = url.toLowerCase(Locale.ROOT).replaceAll("[?#].*", "");
        if (u.endsWith(".m3u8")) return "application/x-mpegurl";
        if (u.endsWith(".aac")) return "audio/aac";
        if (u.endsWith(".ogg") || u.endsWith(".opus")) return "audio/ogg";
        if (u.endsWith(".m4a") || u.endsWith(".mp4")) return "audio/mp4";
        return "audio/mpeg";
    }
}
