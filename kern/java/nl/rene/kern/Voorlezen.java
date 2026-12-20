package nl.rene.kern;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;

/**
 * Voorlezen met de stem van de telefoon (TextToSpeech van Android), zin voor zin. Standaard alleen een stem die op de
 * telefoon zelf werkt (geen netwerk, geen netwerksynthese; ingebouwd eerst), zodat de tekst de telefoon niet verlaat.
 * Alles op de hoofddraad; de app hoort het via {@link Luisteraar}. Geen tekst in het logboek of op schijf.
 *
 * Contract: {@link #magNu(Mag)} (mag er nu voorgelezen worden, bijv. alleen met de app in beeld; zonder: altijd; één
 * instelling voor de hele app).
 * Foutcodes: {@link #GEEN_STEM}, {@link #GELUID_BEZIG}, {@link #MISLUKT}; de app maakt er zelf een tekst van.
 */
public final class Voorlezen {
    private Voorlezen() { }

    public static final String GEEN_STEM = "geen-stem", GELUID_BEZIG = "geluid-bezig", MISLUKT = "mislukt";

    /** Wat de app hoort. Elke methode op de hoofddraad. */
    public interface Luisteraar {
        void start(String id);
        /** Zin `n` (vanaf 0) begint. */
        default void zin(String id, int n) { }
        void klaar(String id);
        void gestopt(String id);
        void fout(String id, String code);
    }
    public interface Mag { boolean nu(); }

    /** Keuzes per beurt. */
    public static final class Opties {
        public final String taal; public final float snelheid; public final String stem; public final boolean alleenZonderInternet;
        public final int gebruik;
        /** @param taal "nl", "en", … @param snelheid 0,5–2 @param stem naam van een stem of "" @param alleenZonderInternet standaard true
         *  @param gebruik AudioAttributes.USAGE_… (Tools: USAGE_ASSISTANT) */
        public Opties(String taal, float snelheid, String stem, boolean alleenZonderInternet, int gebruik) {
            this.taal = taal == null || taal.isEmpty() ? "nl" : taal;
            this.snelheid = Float.isNaN(snelheid) ? 1f : Math.max(0.5f, Math.min(2f, snelheid));
            this.stem = stem == null ? "" : stem;
            this.alleenZonderInternet = alleenZonderInternet;
            this.gebruik = gebruik;
        }
        public static Opties standaard(String taal) { return new Opties(taal, 1f, "", true, AudioAttributes.USAGE_ASSISTANT); }
    }

    // ---------- zuiver (getest in VoorlezenTest) ----------

    /**
     * Hoe geschikt een stem is; -1 = niet gebruiken. Alleen de gevraagde taal, nooit een stem die nog gedownload moet
     * worden; met alleenZonderInternet ook nooit een die internet nodig heeft. Ingebouwd eerst, dan kwaliteit en snelheid.
     */
    public static int score(String lang, String want, boolean network, boolean networkFeature, boolean notInstalled, boolean embedded,
                            int quality, int latency, boolean alleenZonderInternet) {
        if (lang == null || !lang.equalsIgnoreCase(want) || notInstalled) return -1;
        if (alleenZonderInternet && (network || networkFeature)) return -1;
        return (embedded ? 10_000 : 0) + (network || networkFeature ? 0 : 5_000) + Math.max(0, Math.min(500, quality)) * 10 + Math.max(0, 500 - Math.max(0, latency));
    }

    // ---------- de spraakmotor ----------

    private static Handler h;
    private static synchronized Handler h() { if (h == null) h = new Handler(Looper.getMainLooper()); return h; }
    private static TextToSpeech tts;
    private static boolean ready, initing;
    private static volatile List<String> pend; private static String pendId; private static Opties pendOpt;
    private static volatile String curId = "";
    private static int curParts, gen;
    private static Luisteraar lst;
    private static Context app;
    private static Mag mag;
    private static AudioFocusRequest focusReq;
    private static final AudioManager.OnAudioFocusChangeListener FOCUS = ch -> { if (ch == AudioManager.AUDIOFOCUS_LOSS || ch == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) stop(); };

    public static void magNu(Mag m) { mag = m; }
    private static boolean mag() { Mag m = mag; try { return m == null || m.nu(); } catch (Throwable e) { return false; } }

    public static boolean bezig() { return !curId.isEmpty() || pend != null; }

    /** Een hele tekst voorlezen (het vorige stopt); de zinnen komen uit {@link Zinnen}. */
    public static void spreek(Context c, String tekst, String id, Opties o, Luisteraar l) {
        spreekZinnen(c, tekst == null ? null : Collections.singletonList(tekst), id, o, l);
    }

    /** Zinnen na elkaar voorlezen (het vorige stopt); bij elke zin {@link Luisteraar#zin}. Hooguit 2000 zinnen. */
    public static void spreekZinnen(Context c, List<String> zinnen, String id, Opties o, Luisteraar l) {
        final List<String> lijst = zinnen == null ? new ArrayList<>() : new ArrayList<>(zinnen.subList(0, Math.min(2000, zinnen.size())));
        h().post(() -> {
            String eid = id == null ? "" : id;
            try {
                app = c.getApplicationContext(); lst = l;
                boolean leeg = true; for (String z : lijst) if (z != null && !z.trim().isEmpty()) { leeg = false; break; }
                if (leeg) { meld(2, eid, null); return; }
                if (!mag()) { meld(3, eid, null); return; }
                stopNu(false);
                pend = lijst; pendId = eid; pendOpt = o == null ? Opties.standaard("nl") : o;
                if (tts != null && ready) { begin(); return; }
                if (initing) return;
                initing = true; ready = false;
                final int g = ++gen;
                try { tts = new TextToSpeech(app, st -> h().post(() -> klaarVoor(st, g))); }
                catch (Throwable e) { initing = false; tts = null; pend = null; meld(4, eid, GEEN_STEM); }
            } catch (Throwable e) { meld(4, eid, MISLUKT); }
        });
    }

    /** 1 start, 2 klaar, 3 gestopt, 4 fout. Fouten van de app vangen we op. */
    private static void meld(int soort, String id, String code) {
        Luisteraar l = lst;
        if (l == null) return;
        try {
            if (soort == 1) l.start(id); else if (soort == 2) l.klaar(id); else if (soort == 3) l.gestopt(id); else l.fout(id, code);
        } catch (Throwable ignored) { }
    }

    private static void klaarVoor(int status, int g) {
        try {
            if (g != gen || tts == null) return;
            initing = false;
            tts.setOnUtteranceProgressListener(new Voortgang());
            ready = status == TextToSpeech.SUCCESS;
            if (!ready) { String pid = pendId; pend = null; vrij(); meld(4, pid, GEEN_STEM); return; }
            begin();
        } catch (Throwable e) { String pid = pendId; pend = null; vrij(); meld(4, pid, GEEN_STEM); }
    }

    /** De beste stem voor deze opties; false = geen bruikbare. */
    private static boolean kiesStem(Opties o) {
        Voice best = null; int top = -1;
        Set<Voice> all = null;
        try { all = tts.getVoices(); } catch (Throwable ignored) { }
        if (all == null) return false;
        for (Voice v : all) {
            try {
                int sc = scoreVan(v, o);
                if (sc >= 0 && !o.stem.isEmpty() && o.stem.equals(v.getName())) sc += 1_000_000;
                if (sc > top) { top = sc; best = v; }
            } catch (Throwable ignored) { }
        }
        return best != null && tts.setVoice(best) == TextToSpeech.SUCCESS;
    }
    private static int scoreVan(Voice v, Opties o) {
        Set<String> f = v.getFeatures();
        return score(v.getLocale() == null ? null : v.getLocale().getLanguage(), o.taal, v.isNetworkConnectionRequired(),
                f != null && f.contains(TextToSpeech.Engine.KEY_FEATURE_NETWORK_SYNTHESIS), f != null && f.contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED),
                f != null && f.contains(TextToSpeech.Engine.KEY_FEATURE_EMBEDDED_SYNTHESIS), v.getQuality(), v.getLatency(), o.alleenZonderInternet);
    }

    private static void begin() {
        List<String> lijst = pend; String id = pendId; Opties o = pendOpt;
        pend = null;
        if (lijst == null || tts == null) return;
        if (!kiesStem(o)) { meld(4, id, GEEN_STEM); return; }
        int max = Math.max(500, Math.min(3900, TextToSpeech.getMaxSpeechInputLength() - 100));
        List<String> delen = new ArrayList<>(); List<Integer> zinVan = new ArrayList<>();
        for (int z = 0; z < lijst.size(); z++) for (String d : Zinnen.stukken(lijst.get(z), max)) { delen.add(d); zinVan.add(z); }
        if (delen.isEmpty()) { meld(2, id, null); return; }
        if (!mag()) { meld(3, id, null); return; }
        try {
            tts.setAudioAttributes(new AudioAttributes.Builder().setUsage(o.gebruik).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build());
            if (o.snelheid != 1f) tts.setSpeechRate(o.snelheid); // 1 = de snelheid uit de instellingen van de telefoon
        } catch (Throwable ignored) { }
        if (!focus(true, o.gebruik)) { meld(4, id, GELUID_BEZIG); return; }
        curId = id; curParts = delen.size();
        for (int i = 0; i < delen.size(); i++) {
            // Elk stuk weet bij welke zin het hoort: id#stuk#zin (het eerste stuk van een zin meldt zin())
            boolean eerste = i == 0 || !zinVan.get(i).equals(zinVan.get(i - 1));
            int r = tts.speak(delen.get(i), i == 0 ? TextToSpeech.QUEUE_FLUSH : TextToSpeech.QUEUE_ADD, new Bundle(), id + "#" + i + "#" + (eerste ? zinVan.get(i) : -1));
            if (r != TextToSpeech.SUCCESS) { curId = ""; tts.stop(); focus(false, 0); meld(4, id, MISLUKT); return; }
        }
    }

    /** Stoppen (knop, nieuwe vraag, weg uit de app). */
    public static void stop() { h().post(() -> { try { stopNu(true); } catch (Throwable ignored) { } }); }
    private static void stopNu(boolean tell) {
        String id = curId; curId = "";
        String pid = pend != null ? pendId : null; pend = null;
        try { if (tts != null && ready) tts.stop(); } catch (Throwable ignored) { }
        focus(false, 0);
        if (tell && !id.isEmpty()) meld(3, id, null);
        if (tell && pid != null && !pid.isEmpty()) meld(3, pid, null);
    }

    /** De motor vrijgeven (app naar de achtergrond). */
    public static void vrijgeven() { h().post(() -> { try { stopNu(true); } catch (Throwable ignored) { } vrij(); }); }
    private static void vrij() {
        try { if (tts != null) tts.shutdown(); } catch (Throwable ignored) { }
        tts = null; ready = false; initing = false; gen++;
    }

    private static boolean focus(boolean on, int gebruik) {
        try {
            AudioManager am = (AudioManager) app.getSystemService(Context.AUDIO_SERVICE);
            if (Build.VERSION.SDK_INT >= 26) {
                if (on) {
                    focusReq = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                            .setAudioAttributes(new AudioAttributes.Builder().setUsage(gebruik).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build())
                            .setOnAudioFocusChangeListener(FOCUS, h()).build();
                    if (am.requestAudioFocus(focusReq) != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) { focusReq = null; return false; }
                } else if (focusReq != null) { am.abandonAudioFocusRequest(focusReq); focusReq = null; }
            } else {
                if (on) return am.requestAudioFocus(FOCUS, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
                else am.abandonAudioFocus(FOCUS);
            }
        } catch (Throwable ignored) { }
        return true;
    }

    /** "id#stuk#zin" → {stuk, zin}; null als het niet zo is opgebouwd (zuiver). */
    static int[] deel(String u, String id) {
        if (u == null || id == null || !u.startsWith(id + "#")) return null;
        String[] p = u.substring(id.length() + 1).split("#", -1);
        if (p.length != 2) return null;
        try { return new int[]{Integer.parseInt(p[0]), Integer.parseInt(p[1])}; } catch (NumberFormatException e) { return null; }
    }

    /** Meldingen van de spraakmotor (op een eigen draad): naar de hoofddraad. */
    static final class Voortgang extends UtteranceProgressListener {
        @Override public void onStart(String u) {
            h().post(() -> {
                int[] d = deel(u, curId);
                if (d == null) return;
                String id = curId;
                if (d[0] == 0) meld(1, id, null);
                Luisteraar l = lst;
                if (d[1] >= 0 && l != null) try { l.zin(id, d[1]); } catch (Throwable ignored) { }
            });
        }
        @Override public void onDone(String u) {
            h().post(() -> {
                int[] d = deel(u, curId);
                if (d == null || d[0] != curParts - 1) return;
                String id = curId; curId = ""; focus(false, 0); meld(2, id, null);
            });
        }
        @Override @SuppressWarnings("deprecation") public void onError(String u) {
            h().post(() -> {
                if (deel(u, curId) == null) return;
                String id = curId; curId = ""; focus(false, 0); meld(4, id, MISLUKT);
            });
        }
    }

    /** Namen van de stemmen voor deze taal die nu bruikbaar zijn (beste eerst); leeg zolang de motor nog opstart. */
    public static List<String> stemmen(Opties o) {
        List<String> out = new ArrayList<>();
        if (tts == null || !ready || o == null) return out;
        List<Voice> vs = new ArrayList<>();
        try {
            for (Voice v : tts.getVoices()) if (scoreVan(v, o) >= 0) vs.add(v);
            Collections.sort(vs, (a, b) -> scoreVan(b, o) - scoreVan(a, o));
            for (Voice v : vs) out.add(v.getName());
        } catch (Throwable ignored) { }
        return out;
    }
}
