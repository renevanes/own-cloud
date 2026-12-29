package nl.eigencloud.core;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * De regels waarmee deze telefoon meestemt over welke server de leiding heeft (src/cluster/telefoon). Dezelfde regels als een kleine server die
 * scheidsrechter is: nooit twee keer stemmen in dezelfde ronde, en geen stem voor een ander zolang de leider zich net nog meldde.
 *
 * Elke verandering is bewaard voordat het antwoord weggaat. Anders zou de telefoon na een herstart een tweede keer kunnen stemmen.
 */
public final class Scheidsrechter {
    /** Zolang na het laatste teken van een leider krijgt een ander geen stem (`sticky` in src/cluster/config.ts). */
    public static final long GEDULD_MS = 6000;

    /** Milliseconden die ook doorlopen als de telefoon slaapt. */
    public interface Klok { long nu(); }

    /** Bewaart de stand zo dat hij er na uitvallen nog is, of gooit een fout. */
    public interface Bewaren { void bewaar(String json) throws Exception; }

    private final String id;
    private final Klok klok;
    private final Bewaren bewaren;
    private final long geduld;
    private long term;
    private String votedFor;
    private List<Object> members = new ArrayList<>();
    private long knownDurable;
    /** Wanneer hij het laatst een leider hoorde of zijn stem gaf. Bij het starten weet hij dat niet meer, en telt het begin. */
    private long gehoord;
    /** Wat er zeker bewaard is. Lukte bewaren niet, dan verschilt dit van {@link #stand} en gaat er ook de volgende keer geen antwoord uit voordat het lukt. */
    private String veilig;

    public Scheidsrechter(String id, Klok klok, Bewaren bewaren, String bewaard) { this(id, klok, bewaren, bewaard, GEDULD_MS); }

    Scheidsrechter(String id, Klok klok, Bewaren bewaren, String bewaard, long geduld) {
        this.id = id;
        this.klok = klok;
        this.bewaren = bewaren;
        this.geduld = geduld;
        gehoord = klok.nu();
        if (bewaard != null && !bewaard.isEmpty()) {
            Map<String, Object> b = Json.parseObject(bewaard);
            term = Json.num(b, "term").longValue();
            votedFor = Json.str(b, "votedFor");
            members = Json.listAt(b, "members");
            knownDurable = Json.num(b, "knownDurable").longValue();
        }
        veilig = stand();
    }

    /** De stand zoals hij bewaard wordt. */
    synchronized String stand() { return Json.stringify(Json.obj("term", term, "votedFor", votedFor, "members", members, "knownDurable", knownDurable)); }

    /** Lukt het bewaren niet, dan komt er een fout en gaat er dus geen antwoord weg. De stand in het geheugen is dan nooit soepeler dan de bewaarde. */
    public synchronized Map<String, Object> antwoord(Map<String, Object> m) throws Exception {
        String soort = Json.str(m, "type");
        Map<String, Object> uit = "append".equals(soort) ? hoor(m) : "vote".equals(soort) ? stem(m) : Json.obj("term", term);
        String nieuw = stand();
        if (!nieuw.equals(veilig)) { bewaren.bewaar(nieuw); veilig = nieuw; }
        return uit;
    }

    private Map<String, Object> hoor(Map<String, Object> m) {
        long t = Json.num(m, "term").longValue();
        if (t < term) return Json.obj("term", term, "ok", false, "accepted", false);
        if (t > term) { term = t; votedFor = null; }
        gehoord = klok.nu();
        List<Object> l = new ArrayList<>();
        for (Object x : Json.listAt(m, "members")) l.add(Json.obj("id", Json.str(x, "id"), "voter", Boolean.TRUE.equals(Json.path(x, "voter"))));
        members = l;
        knownDurable = Math.max(knownDurable, Json.num(m, "durableSeq").longValue());
        return Json.obj("term", term, "ok", true, "accepted", true);
    }

    private Map<String, Object> stem(Map<String, Object> m) {
        long t = Json.num(m, "term").longValue();
        String van = Json.str(m, "candidateId");
        boolean bij = Json.num(m, "lastSeq").longValue() >= knownDurable;
        if (t < term || klok.nu() - gehoord < geduld || !stemt(van) || !stemt(id)) return nee();
        if (Json.truthy(Json.path(m, "peil"))) return bij ? Json.obj("term", term, "granted", true) : nee();
        if (t > term) { term = t; votedFor = null; }
        if ((votedFor != null && !votedFor.equals(van)) || !bij) return nee();
        votedFor = van;
        gehoord = klok.nu();
        return Json.obj("term", term, "granted", true);
    }

    private Map<String, Object> nee() { return Json.obj("term", term, "granted", false); }

    private boolean stemt(String wie) {
        for (Object x : members) if (wie != null && wie.equals(Json.str(x, "id")) && Boolean.TRUE.equals(Json.path(x, "voter"))) return true;
        return false;
    }
}
