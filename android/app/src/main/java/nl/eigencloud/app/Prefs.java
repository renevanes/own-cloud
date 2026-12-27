package nl.eigencloud.app;

import android.content.Context;
import android.content.SharedPreferences;

import java.io.IOException;
import java.security.GeneralSecurityException;

/**
 * Instellingen van de app (alleen op deze telefoon; Google-back-up van app-gegevens staat uit). Wat bij een cloud hoort, staat er voor
 * elke cloud apart: zie {@link Clouds} en {@link CloudSleutel}.
 */
final class Prefs {
    private Prefs() {}

    static final String CLOUD_URL = "cloudUrl";
    /** "1": je koos zelf iets anders dan de voorgekozen cloud ({@link #presetCloud}); niet meer vanzelf daarheen gaan. */
    static final String PRESET_OFF = "cloud.voorkeuze.uit";
    static final String BACKUP_PHOTOS = "backupPhotos";
    static final String BACKUP_VIDEOS = "backupVideos";
    static final String BACKUP_WIFI_ONLY = "backupWifiOnly";
    static final String BACKUP_CHARGING_ONLY = "backupChargingOnly";
    static final String CALENDAR = "calendar";
    static final String CONTACTS = "contacts";
    /** Contacten uit andere accounts op de telefoon naar je cloud ({@link TelefoonContacten}). */
    static final String CONTACTS_IN = "contactsIn";
    /** Agenda's van Google en andere accounts op de telefoon naar je cloud ({@link TelefoonAgenda}). */
    static final String CALENDAR_IN = "calendarIn";
    /** Meldingen van je cloud op deze telefoon ({@link Meldingen}). De drie hieronder gelden alleen nog bij een oudere cloud. */
    static final String NOTIFY = "notify";
    static final String NOTIFY_MAIL = "notifyMail";
    static final String NOTIFY_HEALTH = "notifyHealth";
    /** Herinneringen van taken als melding ({@link Herinneringen}). */
    static final String NOTIFY_TASKS = "notifyTasks";
    static final String PUSH = "push";
    /** Andere apps mogen hun back-up in je cloud zetten ({@link Bewaarplek}), en dat alleen via wifi versturen. */
    static final String BEWAARPLEK = "bewaarplek";
    static final String BEWAARPLEK_WIFI = "bewaarplek.wifi";
    /** Fouten van de app naar je eigen cloud sturen (Foutlogboek). */
    static final String ERRORS = "fouten";
    /** Het slot op de app ({@link Appslot}), en na hoeveel minuten uit beeld het weer dichtgaat (0: elke keer). */
    static final String SLOT = "slot";
    static final String SLOT_NA = "slot.na";
    /** De kleuren, hoeken en letters van je thema, zoals je cloud ze uitrekende ({@link ThemaRegel}). */
    static final String THEMA = "thema";
    static final String UPDATES = "updates";
    static final String AUTO_INSTALL = "autoInstall";
    /** Nieuwe versies ook via mobiele data ophalen (standaard alleen via wifi). */
    static final String UPDATE_MOBIEL = "update.mobiel";
    /** Laatst geopende Eigen Cloud Dienst (beheer voor aanbieders). */
    static final String DIENST_URL = "dienst.url";
    /** Je eigen Dienst (opgezet in de console van deze telefoon): adres en naam, voor "<naam> beheren" op het startscherm. */
    static final String DIENST_OWN_URL = "dienst.own.url";
    static final String DIENST_OWN_NAME = "dienst.own.name";
    /** De kluis op deze telefoon is alleen voor die Dienst (nog geen eigen cloud): "1" of leeg. */
    static final String DIENST_OWN_ONLY = "dienst.own.only";
    /** Het nummer van de kluis waarvan de sleutel achter de vingerafdruk staat. */
    static final String KLUIS_ID = "kluis.id";
    /** Uitnodiging van een aanbieder (via een eigencloud://uitnodiging-link), tot de console hem heeft verwerkt. */
    static final String INVITE_DIENST = "invite.dienst";
    static final String INVITE_CODE = "invite.code";

    static SharedPreferences get(Context c) { return c.getApplicationContext().getSharedPreferences("eigen", Context.MODE_PRIVATE); }

    static String naam(Context c, String key) { return CloudSleutel.vanTelefoon(key) ? key : CloudSleutel.van(Clouds.nr(c), key); }

    static boolean mag(Context c, String key) { return CloudSleutel.vanTelefoon(key) || !Clouds.weg(c); }

    static String cloudUrl(Context c) { return str(c, CLOUD_URL); }

    /** De cloud waar deze app bij de eerste start meteen heen gaat (bij het bouwen gekozen), of null. */
    static String presetCloud() { return BuildConfig.CLOUD_URL.isEmpty() ? null : BuildConfig.CLOUD_URL; }

    static boolean flag(Context c, String key) {
        boolean def = key.equals(BACKUP_WIFI_ONLY) || key.equals(BEWAARPLEK_WIFI) || key.equals(NOTIFY) || key.equals(NOTIFY_MAIL) || key.equals(NOTIFY_HEALTH) || key.equals(NOTIFY_TASKS) || key.equals(ERRORS) || key.equals(SLOT) || key.equals(UPDATES) || key.equals(AUTO_INSTALL) || key.equals(BACKUP_VIDEOS);
        return get(c).getBoolean(naam(c, key), def);
    }

    static void setFlag(Context c, String key, boolean v) { if (mag(c, key)) get(c).edit().putBoolean(naam(c, key), v).apply(); }

    static long num(Context c, String key) { return get(c).getLong(naam(c, key), 0); }

    static void setNum(Context c, String key, long v) { if (mag(c, key)) get(c).edit().putLong(naam(c, key), v).apply(); }

    static String str(Context c, String key) { return get(c).getString(naam(c, key), null); }

    static void setStr(Context c, String key, String v) { if (mag(c, key)) get(c).edit().putString(naam(c, key), v).apply(); }

    private static final String DICHT = "slot:";

    /**
     * Voor wat uit je cloud komt, zoals afspraken en taken voor de widgets en de wekker: versleuteld met de sleutel uit de beveiligde
     * hardware ({@link DeviceSecrets}). Lukt dat even niet, dan blijft het vorige staan tot de volgende ronde.
     */
    static void setDicht(Context c, String key, String v) {
        if (v == null) { setStr(c, key, null); return; }
        try {
            setStr(c, key, DICHT + DeviceSecrets.encrypt(naam(c, key), v));
        } catch (GeneralSecurityException | IOException | RuntimeException e) { /* de beveiligde opslag hapert */ }
    }

    /** Wat {@link #setDicht} bewaarde, of null. Wat een oudere versie van de app nog zonder slot bewaarde, lezen we ook. */
    static String dicht(Context c, String key) {
        String s = str(c, key);
        if (s == null || !s.startsWith(DICHT)) return s;
        try {
            return DeviceSecrets.decrypt(naam(c, key), s.substring(DICHT.length()));
        } catch (GeneralSecurityException | IOException | RuntimeException e) {
            return null;
        }
    }
}
