package nl.eigencloud.core.fotos;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Calendar;
import java.util.HashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import nl.eigencloud.core.Json;

/**
 * Google Takeout-metadata bij foto's, zoals src/import/photos.ts en src/import/takeout.ts het doen: welk
 * JSON-bestand bij welke foto hoort (Google gebruikt wisselende en afgekapte namen), wat erin staat (datum, plaats,
 * beschrijving, favoriet), welke map een album is, en welke bestanden foto's of video's zijn.
 */
public final class TakeoutSidecar {
    private TakeoutSidecar() {}

    /** Gegevens uit het JSON-bestand naast een foto. Velden zijn null als Google ze niet gaf. */
    public static final class Meta {
        public Long takenAt;
        public Double lat;
        public Double lon;
        public String description;
        public boolean favorite;

        public Map<String, Object> toJson() {
            Map<String, Object> m = Json.obj();
            if (takenAt != null) m.put("t", takenAt);
            if (lat != null) m.put("la", lat);
            if (lon != null) m.put("lo", lon);
            if (description != null) m.put("d", description);
            if (favorite) m.put("f", true);
            return m;
        }

        public static Meta fromJson(Map<String, Object> m) {
            Meta x = new Meta();
            Number t = Json.num(m, "t"), la = Json.num(m, "la"), lo = Json.num(m, "lo");
            x.takenAt = t == null ? null : t.longValue();
            x.lat = la == null ? null : la.doubleValue();
            x.lon = lo == null ? null : lo.doubleValue();
            x.description = Json.str(m, "d");
            x.favorite = Json.truthy(m.get("f"));
            return x;
        }
    }

    private static final java.util.Set<String> IMAGE = new java.util.HashSet<>(java.util.Arrays.asList(
            ".jpg", ".jpeg", ".png", ".gif", ".webp", ".heic", ".heif", ".tif", ".tiff", ".avif", ".dng", ".bmp",
            ".jfif", ".jpe", ".cr2", ".cr3", ".nef", ".arw", ".orf", ".rw2", ".raf"));
    private static final java.util.Set<String> VIDEO = new java.util.HashSet<>(java.util.Arrays.asList(
            ".mp4", ".mov", ".m4v", ".3gp", ".avi", ".mkv", ".webm", ".mts", ".m2ts", ".mpg", ".mpeg", ".wmv", ".3g2", ".mp"));
    private static final Map<String, String> MIME = new HashMap<>();
    static {
        String[] kv = {".jpg", "image/jpeg", ".jpeg", "image/jpeg", ".png", "image/png", ".gif", "image/gif", ".webp", "image/webp",
                ".heic", "image/heic", ".heif", "image/heif", ".tif", "image/tiff", ".tiff", "image/tiff", ".avif", "image/avif",
                ".dng", "image/x-adobe-dng", ".bmp", "image/bmp", ".mp4", "video/mp4", ".mov", "video/quicktime", ".m4v", "video/mp4",
                ".3gp", "video/3gpp", ".avi", "video/x-msvideo", ".mkv", "video/x-matroska", ".webm", "video/webm", ".mts", "video/mp2t",
                ".jfif", "image/jpeg", ".jpe", "image/jpeg", ".cr2", "image/x-canon-cr2", ".cr3", "image/x-canon-cr3", ".nef", "image/x-nikon-nef",
                ".arw", "image/x-sony-arw", ".orf", "image/x-olympus-orf", ".rw2", "image/x-panasonic-rw2", ".raf", "image/x-fuji-raf",
                ".m2ts", "video/mp2t", ".mpg", "video/mpeg", ".mpeg", "video/mpeg", ".wmv", "video/x-ms-wmv", ".3g2", "video/3gpp2", ".mp", "video/mp4"};
        for (int i = 0; i < kv.length; i += 2) MIME.put(kv[i], kv[i + 1]);
    }

    static String ext(String name) {
        String base = baseName(name);
        int dot = base.lastIndexOf('.');
        return dot <= 0 ? "" : base.substring(dot).toLowerCase(Locale.ROOT);
    }

    static String baseName(String path) {
        int slash = path.lastIndexOf('/');
        return slash < 0 ? path : path.substring(slash + 1);
    }

    /** Foto of video volgens dezelfde lijst als isMediaFile in src/photos/store.ts. */
    public static boolean isMedia(String name) { String e = ext(name); return IMAGE.contains(e) || VIDEO.contains(e); }

    public static boolean isVideo(String name) { return VIDEO.contains(ext(name)); }

    public static String mime(String name) {
        String m = MIME.get(ext(name));
        return m == null ? "application/octet-stream" : m;
    }

    /** Herkent Takeout-paden in alle talen die Google gebruikt voor Foto's (PHOTOS_ROOT in takeout.ts). */
    private static final Pattern PHOTOS_ROOT = Pattern.compile("(^|/)(Google Photos?|Google Foto(?:['’_]?s)?)/", Pattern.CASE_INSENSITIVE);
    /** Mappen die Google zelf aanmaakt per jaar: geen echt album. */
    private static final Pattern YEAR_FOLDER = Pattern.compile("^(?:photos from|foto['’_]?s (?:van|uit)|photos de|fotos von|fotos aus) (\\d{4})$", Pattern.CASE_INSENSITIVE);
    /** Wat je zelf hebt weggegooid komt niet terug. */
    private static final Pattern TRASH_FOLDER = Pattern.compile("^(trash|prullenbak|bin|papierkorb|corbeille)$", Pattern.CASE_INSENSITIVE);
    /** Het archief van Google: gewone foto's die je uit de tijdlijn had gehaald. Ze gaan mee, maar het is geen album. */
    private static final Pattern NO_ALBUM = Pattern.compile("^(archive|archief|archiv|google (photos|foto['’_]?s)|takeout)$", Pattern.CASE_INSENSITIVE);

    /** Pad binnen "Google Foto's/" (bijv. "Vakantie Italië/IMG_1.jpg"), of null als het geen Foto's-bestand is. */
    public static String photosRel(String zipPath) {
        String name = zipPath.replace('\\', '/');
        if (name.endsWith("/") || Arrays.asList(name.split("/")).contains("..")) return null;
        Matcher m = PHOTOS_ROOT.matcher(name);
        if (!m.find()) return null;
        return name.substring(m.end());
    }

    /** Map waarin het bestand staat (binnen Google Foto's), of null als het er direct in staat. */
    public static String folder(String rel) {
        int slash = rel.lastIndexOf('/');
        if (slash < 0) return null;
        String dir = rel.substring(0, slash);
        int prev = dir.lastIndexOf('/');
        return prev < 0 ? dir : dir.substring(prev + 1);
    }

    /** Staat dit in de prullenbak van Google? (inPrullenbak in photos.ts) */
    public static boolean inTrash(String rel) {
        String[] d = rel.split("/");
        for (int i = 0; i < d.length - 1; i++) if (TRASH_FOLDER.matcher(d[i]).matches()) return true;
        return false;
    }

    /** Albumnaam voor deze map, of null voor jaar-mappen en de hoofdmap. */
    public static String album(String folder) {
        if (folder == null || folder.isEmpty()) return null;
        if (YEAR_FOLDER.matcher(folder).matches() || NO_ALBUM.matcher(folder).matches()) return null;
        return folder;
    }

    /** Zonder gegevens van Google weten we alleen de tijd in de zip, en dat is vaak de dag van de export. Dan weet de jaarmap het beter (voegFotoToe in photos.ts). */
    public static long inYear(String folder, long time) {
        Matcher m = YEAR_FOLDER.matcher(folder == null ? "" : folder);
        if (!m.matches()) return time;
        Calendar c = Calendar.getInstance(TimeZone.getTimeZone("UTC"));
        c.setTimeInMillis(time);
        int year = Integer.parseInt(m.group(1));
        if (time > 0 && c.get(Calendar.YEAR) == year) return time;
        c.clear();
        c.set(year, Calendar.JANUARY, 1, 12, 0);
        return c.getTimeInMillis();
    }

    private static final Pattern NR = Pattern.compile("^(.*)\\((\\d+)\\)$");
    private static final Pattern DUP = Pattern.compile("^(.*)\\((\\d+)\\)(\\.[^.]+)$");
    private static final Pattern EDITED = Pattern.compile("-(edited|bewerkt|bearbeitet|modifié)(?=(\\(\\d+\\))?\\.[^.]+$)", Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);
    private static final Pattern JSON_EXT = Pattern.compile("\\.json$", Pattern.CASE_INSENSITIVE);
    private static final Pattern SUPPL = Pattern.compile("\\.s(u(p(p[a-z-]*)?)?)?$");
    private static final Pattern EXT = Pattern.compile("\\.[^.]+$");

    /**
     * Zoekt het JSON-bestand dat Google Takeout naast een foto zet, met dezelfde regels als sidecarZoeker in photos.ts: foto.jpg.json,
     * foto.jpg.supplemental-metadata.json, afgekapte namen (max ~51 tekens), en bij "foto(1).jpg" het volgnummer achteraan:
     * foto.jpg(1).json of foto.jpg.supplemental-metadata(1).json. Eén keer maken per map; zoeken gaat dan meteen.
     */
    public static final class Finder {
        private final Map<String, String> stems = new HashMap<>(), photos = new HashMap<>();

        public Finder(Iterable<String> jsonsInDir) {
            for (String j : jsonsInDir) {
                String whole = JSON_EXT.matcher(j).replaceFirst("");
                Matcher m = NR.matcher(whole);
                boolean nr = m.matches();
                stems.put(key(whole, ""), j);
                if (nr) stems.putIfAbsent(key(m.group(1), m.group(2)), j);
                // "IMG_9.HEIC.supplemental-metadata.json" is ook van het filmpje IMG_9.MP4 (bewegende foto).
                String of = SUPPL.matcher(nr ? m.group(1) : whole).replaceFirst("");
                if (isMedia(of)) photos.put(key(of.substring(0, of.length() - ext(of).length()), nr ? m.group(2) : ""), j);
            }
        }

        private static String key(String s, String n) { return s + '\0' + n; }

        public String find(String media) {
            String name = baseName(media);
            List<String[]> candidates = new ArrayList<>();
            for (String c : new LinkedHashSet<>(Arrays.asList(name, EDITED.matcher(name).replaceFirst("")))) {
                candidates.add(new String[] {c, ""});
                Matcher dup = DUP.matcher(c);
                if (dup.matches()) candidates.add(new String[] {dup.group(1) + dup.group(3), dup.group(2)});
            }
            for (String[] k : candidates) {
                String c = k[0], n = k[1], longName = c + ".supplemental-metadata", exact = stems.get(key(c, n));
                if (exact != null) return exact;
                // Afgekapt: korter dan de naam zelf alleen als die al lang was.
                for (int l = longName.length(); l >= Math.min(30, c.length() + 1); l--) {
                    String j = stems.get(key(longName.substring(0, l), n));
                    if (j != null) return j;
                }
                String bare = stems.get(key(EXT.matcher(c).replaceFirst(""), n));
                if (bare != null) return bare;
            }
            if (isVideo(name)) for (String[] k : candidates) {
                String j = photos.get(key(EXT.matcher(k[0]).replaceFirst(""), k[1]));
                if (j != null) return j;
            }
            return null;
        }
    }

    public static String find(String media, List<String> jsonsInDir) { return new Finder(jsonsInDir).find(media); }

    private static final Pattern META_NAME = Pattern.compile("^meta.*", Pattern.CASE_INSENSITIVE);

    /** De echte naam van het album uit metadata.json (de map is ingekort en mist leestekens), of null als dit geen albumbestand is. */
    public static String albumTitle(String rel, String json) {
        if (!META_NAME.matcher(baseName(rel)).matches()) return null;
        Map<String, Object> j;
        try { j = Json.asMap(Json.parse(json)); } catch (RuntimeException e) { return null; }
        if (j == null || Json.truthy(j.get("photoTakenTime")) || !(j.get("title") instanceof String)) return null;
        String t = ((String) j.get("title")).trim();
        return t.isEmpty() ? null : t;
    }

    /** Leest het JSON-bestand; null als het geen geldige JSON is. */
    public static Meta parse(String json) {
        Map<String, Object> j;
        try {
            j = Json.asMap(Json.parse(json));
        } catch (RuntimeException e) {
            return null;
        }
        if (j == null) return null;
        Meta m = new Meta();
        Object ts = Json.path(j, "photoTakenTime", "timestamp");
        double t = number(ts);
        if (t > 0) m.takenAt = (long) (t * 1000);
        Map<String, Object> geo = Json.map(j, "geoData");
        if (geo == null || number(geo.get("latitude")) == 0 || Double.isNaN(number(geo.get("latitude")))) geo = Json.map(j, "geoDataExif");
        if (geo != null) {
            double la = number(geo.get("latitude")), lo = number(geo.get("longitude"));
            if (la != 0 && lo != 0 && !Double.isNaN(la) && !Double.isNaN(lo) && Math.abs(la) <= 90 && Math.abs(lo) <= 180) { m.lat = la; m.lon = lo; }
        }
        Object d = j.get("description");
        if (d instanceof String && !((String) d).isEmpty()) m.description = (String) d;
        m.favorite = Boolean.TRUE.equals(j.get("favorited"));
        return m;
    }

    /** Getal zoals JavaScript's Number(x): tekst wordt omgezet, de rest is NaN. */
    static double number(Object o) {
        if (o instanceof Number) return ((Number) o).doubleValue();
        if (o instanceof String) {
            try { return Double.parseDouble(((String) o).trim()); } catch (NumberFormatException e) { return Double.NaN; }
        }
        return Double.NaN;
    }
}
