package nl.eigencloud.app;

/**
 * Hoe ver het bijwerken van de app is, voor de melding op de telefoon en de strook in de app (web/features/bijwerken.js).
 * Zonder Android-klassen, zodat het te testen is (UpdateStandTest).
 */
final class UpdateStand {
    /** OPHALEN: bezig; WACHT: verbinding even weg, gaat zo verder; WIFI, LATER en HALF: gestopt, een deel is binnen. */
    static final String OPHALEN = "ophalen", WACHT = "wacht", WIFI = "wifi", LATER = "later", HALF = "half", INSTALLEREN = "installeren";
    /** Zo vaak hooguit een nieuw percentage: Android laat meldingen die te snel veranderen weg. */
    private static final long TEMPO_MS = 500;

    final String versie, fase;
    final int procent;

    UpdateStand(String versie, String fase, int procent) {
        this.versie = versie;
        this.fase = fase;
        this.procent = procent;
    }

    static int procent(long klaar, long totaal) { return totaal <= 0 ? 0 : (int) Math.max(0, Math.min(100, klaar * 100 / totaal)); }

    /** Is dit nieuws genoeg om te tonen? Een andere fase altijd, een ander percentage niet te snel achter elkaar. */
    boolean tonen(UpdateStand vorige, long sindsVorige) {
        if (vorige == null || !fase.equals(vorige.fase) || !versie.equals(vorige.versie)) return true;
        return procent != vorige.procent && sindsVorige >= TEMPO_MS;
    }

    /** Er gebeurt nu iets; anders wacht hij op wifi, op later of op jou. */
    boolean bezig() { return fase.equals(OPHALEN) || fase.equals(WACHT) || fase.equals(INSTALLEREN); }

    String titel() {
        if (fase.equals(INSTALLEREN)) return "Versie " + versie + " wordt geïnstalleerd";
        if (fase.equals(WIFI)) return "Versie " + versie + " wacht op wifi";
        if (fase.equals(LATER) || fase.equals(HALF)) return "Versie " + versie + " is nog niet helemaal binnen";
        return "Versie " + versie + " wordt opgehaald";
    }

    String tekst() {
        switch (fase) {
            case INSTALLEREN: return "De app sluit zo even";
            case WACHT: return procent + "% · even geen verbinding, gaat zo verder";
            case WIFI: return procent + "% is binnen. Tik om nu verder te gaan";
            case LATER: return procent + "% is binnen. Het ophalen gaat straks vanzelf verder";
            case HALF: return procent + "% is binnen. Tik om verder te gaan";
            default: return procent + "%";
        }
    }
}
