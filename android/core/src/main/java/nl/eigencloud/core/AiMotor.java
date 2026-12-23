package nl.eigencloud.core;

import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.File;
import java.io.IOException;
import java.io.InputStreamReader;
import java.io.OutputStreamWriter;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * De AI-motor (motor/llm.cpp) als kindproces, zoals src/assistent/motor.ts op de server: één JSON-regel per bericht via stdin
 * en stdout. Er is geen poort en geen netwerk; alleen wie dit proces startte kan ermee praten. Eén antwoord tegelijk.
 */
public final class AiMotor {
    /** Krijgt de tekst van een antwoord terwijl die ontstaat. */
    public interface Stukje { void tekst(String t); }

    private static final Map<String, Object> EINDE = Json.obj("gestopt", true);
    /** Zo lang mag er niets komen: bij het laden, en tijdens een antwoord (het lezen van een lange vraag kost tijd). */
    private static final long LADEN = 180, STIL = 300;

    private final Process proces;
    private final BufferedWriter in;
    private final LinkedBlockingQueue<Map<String, Object>> uit = new LinkedBlockingQueue<>();
    private volatile boolean dood;

    private AiMotor(Process p) {
        proces = p;
        in = new BufferedWriter(new OutputStreamWriter(p.getOutputStream(), StandardCharsets.UTF_8));
    }

    /** Start de motor en wacht tot het model geladen is. */
    public static AiMotor start(File programma, File thuis, File model, int kernen, boolean zuinig) throws IOException {
        List<String> cmd = new ArrayList<>(Arrays.asList(programma.getPath(), "-m", model.getPath(), "-c", "4096", "-t", String.valueOf(kernen), "--nothink"));
        if (zuinig) cmd.add("--zuinig");
        ProcessBuilder pb = new ProcessBuilder(cmd).redirectError(ProcessBuilder.Redirect.to(new File("/dev/null")));
        pb.environment().put("HOME", thuis.getPath());
        AiMotor m = new AiMotor(pb.start());
        Thread lezer = new Thread(m::lees, "ai-motor");
        lezer.setDaemon(true);
        lezer.start();
        try {
            if (!Json.truthy(m.volgende(LADEN).get("ready"))) throw new IOException("De assistent startte niet.");
        } catch (IOException e) {
            m.sluit();
            throw e;
        }
        return m;
    }

    private void lees() {
        try (BufferedReader r = new BufferedReader(new InputStreamReader(proces.getInputStream(), StandardCharsets.UTF_8))) {
            for (String l; (l = r.readLine()) != null; ) {
                try { uit.add(Json.parseObject(l)); } catch (RuntimeException e) { /* geen bericht van de motor */ }
            }
        } catch (IOException e) { /* gestopt */ }
        dood = true;
        uit.add(EINDE);
    }

    private Map<String, Object> volgende(long seconden) throws IOException {
        Map<String, Object> r;
        try { r = uit.poll(seconden, TimeUnit.SECONDS); }
        catch (InterruptedException e) { Thread.currentThread().interrupt(); throw new IOException("Onderbroken."); }
        if (r == null) { sluit(); throw new IOException("De assistent reageerde te lang niet."); }
        if (r == EINDE) throw new IOException("De assistent is gestopt, waarschijnlijk door te weinig geheugen. Sluit andere apps of kies een kleiner model.");
        if (r.get("error") != null) throw new IOException(Json.str(r, "error"));
        return r;
    }

    /** Eén antwoord; komt terug als het klaar is. Geeft true als het met {@link #stop()} is afgebroken. */
    public boolean vraag(List<Object> berichten, int max, double temp, Stukje s) throws IOException {
        uit.clear(); // resten van een eerder antwoord
        if (dood) throw new IOException("De assistent is gestopt.");
        stuur(Json.stringify(Json.obj("op", "chat", "messages", berichten, "max", max, "temp", temp)));
        while (true) {
            Map<String, Object> r = volgende(STIL);
            if (Json.truthy(r.get("done"))) return Json.truthy(r.get("cancelled"));
            String t = Json.str(r, "t");
            if (t != null && !t.isEmpty()) s.tekst(t);
        }
    }

    /** Stopt het antwoord dat bezig is; het geladen model blijft staan. */
    public void stop() { try { stuur("{\"op\":\"cancel\"}"); } catch (IOException e) { /* al gestopt */ } }

    private synchronized void stuur(String regel) throws IOException {
        in.write(regel);
        in.write('\n');
        in.flush();
    }

    public boolean leeft() { return !dood; }

    /** Alles stoppen en het geheugen vrijgeven. */
    public void sluit() {
        dood = true;
        proces.destroy();
        try { if (!proces.waitFor(2, TimeUnit.SECONDS)) proces.destroyForcibly(); }
        catch (InterruptedException e) { proces.destroyForcibly(); Thread.currentThread().interrupt(); }
    }
}
