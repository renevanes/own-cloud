package nl.rene.kern;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Paths;

public class KernTest {
    public static void main(String[] a) throws Exception {
        String bestand = new String(Files.readAllBytes(Paths.get("kern/VERSION")), StandardCharsets.UTF_8).trim();
        if (!bestand.equals(Kern.VERSIE)) throw new AssertionError("Kern.VERSIE " + Kern.VERSIE + " ≠ kern/VERSION " + bestand);
        if (!Kern.VERSIE.matches("\\d+\\.\\d+\\.\\d+")) throw new AssertionError("geen semver: " + Kern.VERSIE);
        System.out.println("KernTest OK " + Kern.VERSIE);
    }
}
