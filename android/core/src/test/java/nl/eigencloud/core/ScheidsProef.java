package nl.eigencloud.core;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;

/**
 * De lijn van de telefoon als los programma, voor test/telefoon-cloud.test.ts: die laat hem meestemmen in een cloud met echte servers.
 * Gebruik: java nl.eigencloud.core.ScheidsProef <koppeling.json> <stand.json> <geduld in ms>. Stopt als zijn invoer dichtgaat.
 */
public final class ScheidsProef {
    public static void main(String[] args) throws Exception {
        Map<String, Object> k = Json.parseObject(new String(Files.readAllBytes(Paths.get(args[0])), StandardCharsets.UTF_8));
        Path stand = Paths.get(args[1]);
        Set<String> wakker = ConcurrentHashMap.newKeySet();
        ScheidsLijn[] lijn = { null };
        lijn[0] = new ScheidsLijn(new ScheidsLijn.Toestel() {
            @Override public long nu() { return System.nanoTime() / 1_000_000; }
            @Override public void bewaar(String json) throws Exception { Files.write(stand, json.getBytes(StandardCharsets.UTF_8)); }
            @Override public void wakker(String l, boolean aan) { if (aan) wakker.add(l); else wakker.remove(l); }
            @Override public void veranderd() { if (lijn[0] != null) zeg("stand " + Json.stringify(lijn[0].stand())); }
            @Override public void geweigerd() { zeg("geweigerd"); }
            @Override public void servers(String json) { zeg("servers " + json); }
        }, Json.str(k, "id"), Json.str(k, "sleutel"), "cloud.oud.nl", Json.listAt(k, "servers"), Files.exists(stand) ? new String(Files.readAllBytes(stand), StandardCharsets.UTF_8) : null, Long.parseLong(args[2]));
        lijn[0].start();
        for (int c; (c = System.in.read()) != -1; ) if (c == 'w') lijn[0].wek(true); else if (c == '?') zeg("wakker " + wakker.size());
        lijn[0].stop();
    }

    private static synchronized void zeg(String s) { System.out.println(s); System.out.flush(); }
}
