package nl.eigencloud.core;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.regex.Pattern;

/**
 * Eén ingesproken vraag naar tekst met whisper.cpp (spraak/bouw.sh) als kindproces, zoals verstaVraag in
 * src/persoonlijk/uitschrijven/luisteraar.ts op de server. Het geluid gaat erin via stdin en de tekst komt terug via stdout: er komt
 * niets op schijf en er is geen netwerk.
 */
public final class AiSpraak {
    private static final int HZ = 16_000;
    /** Wat het model bij stilte verzint: het leerde van ondertitels. Dezelfde regel als in luisteraar.ts. */
    private static final Pattern VERZONNEN = Pattern.compile("^\\W*(?:(?:ondertite(?:ls|ling|ld)|subtitles?|untertitel|sous-titr\\w+)\\b.*(?:amara|community|gemeenschap|door|by|von|par|tv|zdf|ard).*|tv gelderland \\d{4}|(?:\\[|\\().{0,40}(?:\\]|\\))|(?:bedankt voor het kijken|thanks for watching)\\W*)\\W*$", Pattern.CASE_INSENSITIVE);

    private AiSpraak() { }

    /** Hoeveel van zijn venster van 30 seconden het model bekijkt; 0 = alles, en dat krijgt het kleinste model altijd. Gelijk aan venster in luisteraar.ts. */
    public static int venster(double seconden, long modelGrootte) { return seconden > 20 || modelGrootte < 100_000_000L ? 0 : Math.max(512, (int) Math.ceil(seconden * 50) + 256); }

    /** De kop van een wav-bestand: 16.000 metingen per seconde, 16 bits, mono. */
    static byte[] kop(int bytes) {
        return ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN).put(ascii("RIFF")).putInt(36 + bytes).put(ascii("WAVEfmt ")).putInt(16).putShort((short) 1).putShort((short) 1)
                .putInt(HZ).putInt(HZ * 2).putShort((short) 2).putShort((short) 16).put(ascii("data")).putInt(bytes).array();
    }
    private static byte[] ascii(String s) { return s.getBytes(StandardCharsets.US_ASCII); }

    /** De regels van het model als één tekst, zonder wat het bij stilte verzint. */
    static String opschonen(String ruw) {
        List<String> uit = new ArrayList<>();
        for (String r : ruw.split("\n")) {
            String t = r.replaceAll("\\s+", " ").trim();
            int n = uit.size();
            if (!t.isEmpty() && !VERZONNEN.matcher(t).matches() && !(n > 1 && t.equals(uit.get(n - 1)) && t.equals(uit.get(n - 2)))) uit.add(t);
        }
        return String.join(" ", uit);
    }

    /** pcm: kaal geluid, 16.000 metingen per seconde, mono, 16 bits. Komt terug als de tekst er is; leeg als er niets te verstaan was. */
    public static String versta(File programma, File thuis, File model, byte[] pcm, String taal, int kernen) throws IOException {
        double seconden = pcm.length / (HZ * 2.0);
        List<String> cmd = new ArrayList<>(Arrays.asList(programma.getPath(), "-m", model.getPath(), "-f", "-", "-l", taal, "-t", String.valueOf(kernen), "-mc", "0", "-np", "-nt", "-otxt"));
        int deel = venster(seconden, model.length());
        if (deel > 0) cmd.addAll(Arrays.asList("-ac", String.valueOf(deel)));
        ProcessBuilder pb = new ProcessBuilder(cmd).redirectError(ProcessBuilder.Redirect.to(new File("/dev/null")));
        pb.environment().put("HOME", thuis.getPath());
        Process p = pb.start();
        Thread klok = new Thread(() -> {
            try { Thread.sleep(120_000 + (long) (seconden * 5000)); p.destroyForcibly(); } catch (InterruptedException e) { /* op tijd klaar */ }
        }, "ai-spraak-klok");
        klok.setDaemon(true);
        klok.start();
        try {
            try (OutputStream in = p.getOutputStream()) { in.write(kop(pcm.length)); in.write(pcm); }
            catch (IOException e) { /* het programma stopte al: de uitkomst hieronder zegt genoeg */ }
            ByteArrayOutputStream uit = new ByteArrayOutputStream();
            try (InputStream r = p.getInputStream()) { byte[] b = new byte[4096]; for (int n; (n = r.read(b)) > 0; ) uit.write(b, 0, n); }
            if (p.waitFor() != 0) throw new IOException("Het verstaan lukte niet. Probeer het opnieuw.");
            return opschonen(uit.toString("UTF-8"));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("Onderbroken.");
        } finally {
            klok.interrupt();
            p.destroy();
        }
    }
}
