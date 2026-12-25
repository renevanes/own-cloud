package nl.eigencloud.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;

import nl.eigencloud.core.Json;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;

/**
 * Voorlezen (web/shared/voorlezen.js) met de stem van de telefoon. Alleen stemmen die op de telefoon zelf staan: een stem die de tekst
 * naar internet stuurt om hem uit te spreken gebruiken we niet. De pagina houdt bij waar je bent; hier staat alleen wat er nu klinkt.
 */
final class Voorlezer {
    private static final int VOORUIT = 40, MAX_TEKST = 3900; // Android neemt per keer hooguit 4000 tekens

    private final Context app;
    private final Consumer<Object> naarPagina;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final AudioManager geluid;
    private final AudioFocusRequest beurt;
    private TextToSpeech stem;
    private boolean klaar;
    private Map<String, Object> wacht;
    private long nummer = -1;
    private List<?> zinnen;
    private int gezet;

    Voorlezer(Context c, Consumer<Object> naarPagina) {
        app = c.getApplicationContext();
        this.naarPagina = naarPagina;
        geluid = app.getSystemService(AudioManager.class);
        beurt = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN).setAudioAttributes(soort())
                .setOnAudioFocusChangeListener(w -> { if (w == AudioManager.AUDIOFOCUS_LOSS || w == AudioManager.AUDIOFOCUS_LOSS_TRANSIENT) meld("pauze", nummer, 0); }, main).build();
    }

    private static AudioAttributes soort() {
        return new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
    }

    /** {id, zinnen, vanaf, taal, tempo}: begin hiermee. Leeg: stil. Altijd vanaf de hoofddraad. */
    void doe(Map<String, Object> s) {
        stil();
        if (!(s.get("zinnen") instanceof List) || !(s.get("id") instanceof Number)) return;
        if (stem == null) {
            klaar = false;
            stem = new TextToSpeech(app, uitslag -> main.post(() -> begonnen(uitslag)));
        }
        if (klaar) lees(s); else wacht = s;
    }

    private void begonnen(int uitslag) {
        Map<String, Object> s = wacht;
        wacht = null;
        if (stem == null) return;
        klaar = uitslag == TextToSpeech.SUCCESS;
        if (klaar) {
            stem.setAudioAttributes(soort());
            stem.setOnUtteranceProgressListener(luister);
            if (s != null) lees(s);
        } else {
            stem.shutdown();
            stem = null;
            if (s != null) meld("stem", ((Number) s.get("id")).longValue(), 0);
        }
    }

    private void lees(Map<String, Object> s) {
        nummer = ((Number) s.get("id")).longValue();
        zinnen = (List<?>) s.get("zinnen");
        Object taal = s.get("taal"), tempo = s.get("tempo"), vanaf = s.get("vanaf");
        Voice v = kies(Locale.forLanguageTag(taal == null ? "nl" : taal.toString()));
        if (v == null || stem.setVoice(v) != TextToSpeech.SUCCESS) { meld("stem", nummer, 0); return; }
        stem.setSpeechRate(tempo instanceof Number ? Math.max(0.5f, Math.min(3f, ((Number) tempo).floatValue())) : 1f);
        if (geluid.requestAudioFocus(beurt) == AudioManager.AUDIOFOCUS_REQUEST_FAILED) { meld("fout", nummer, 0); return; }
        gezet = vanaf instanceof Number ? Math.max(0, ((Number) vanaf).intValue()) : 0;
        if (gezet >= zinnen.size()) meld("klaar", nummer, 0); else vul(gezet);
    }

    /** Een stem op de telefoon zelf voor deze taal: het liefst de stem die je bij Android koos, anders de beste. */
    private Voice kies(Locale taal) {
        Set<Voice> alle;
        Voice nu;
        try { alle = stem.getVoices(); nu = stem.getDefaultVoice(); } catch (RuntimeException e) { return null; } // sommige toestellen kunnen dit niet opvragen
        if (alle == null) return null;
        Voice beste = null;
        int punten = -1;
        for (Voice v : alle) {
            if (v.isNetworkConnectionRequired() || !v.getLocale().getLanguage().equals(taal.getLanguage())) continue;
            if (v.getFeatures() != null && v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) continue;
            int p = v.getQuality() + (v.equals(nu) ? 5000 : 0) + (v.getLocale().getCountry().equals(taal.getCountry()) ? 1000 : 0);
            if (p > punten) { punten = p; beste = v; }
        }
        return beste;
    }

    /** Een paar zinnen vooruit klaarzetten, niet het hele hoofdstuk: dan stopt het ook meteen als dat moet. */
    private void vul(int bezig) {
        for (; gezet < zinnen.size() && gezet < bezig + VOORUIT; gezet++) {
            Object z = zinnen.get(gezet);
            String t = z == null ? "" : z.toString();
            if (t.length() >= MAX_TEKST) t = t.substring(0, MAX_TEKST - 1);
            if (stem.speak(t, TextToSpeech.QUEUE_ADD, new Bundle(), nummer + ":" + gezet) != TextToSpeech.SUCCESS) { meld("fout", nummer, 0); return; }
        }
    }

    private void stil() {
        nummer = -1;
        zinnen = null;
        wacht = null;
        if (stem != null && klaar) stem.stop();
        geluid.abandonAudioFocusRequest(beurt);
    }

    void dicht() {
        stil();
        if (stem != null) stem.shutdown();
        stem = null;
    }

    private void meld(String wat, long id, int zin) { if (id >= 0) naarPagina.accept(Json.obj("type", "voorlezen", "wat", wat, "id", id, "zin", zin)); }

    private final UtteranceProgressListener luister = new UtteranceProgressListener() {
        private void bij(String uiting, String wat) {
            int punt = uiting.indexOf(':');
            long id = Long.parseLong(uiting.substring(0, punt));
            int zin = Integer.parseInt(uiting.substring(punt + 1));
            main.post(() -> {
                if (id != nummer) return;
                if (wat.equals("zin")) { meld("zin", id, zin); vul(zin); }
                else if (wat.equals("fout")) { stil(); meld("fout", id, zin); }
                else if (zin >= zinnen.size() - 1) meld("klaar", id, zin);
            });
        }

        @Override public void onStart(String uiting) { bij(uiting, "zin"); }

        @Override public void onDone(String uiting) { bij(uiting, "klaar"); }

        @Override @SuppressWarnings("deprecation") public void onError(String uiting) { bij(uiting, "fout"); }

        @Override public void onError(String uiting, int code) { bij(uiting, "fout"); }
    };
}
