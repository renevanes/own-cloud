package nl.eigencloud.core;

import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Pattern;

/**
 * Kosten en budget voor de instellingen van het cluster (Admin.consoleSettings), gelijk aan src/cluster/costs.ts. Het scherm zelf komt uit de
 * gedeelde code (src/console/routes/overzicht.ts).
 */
public final class Costs {
    private Costs() {}

    /** Math.round(n * 100) / 100 */
    static double r2(double n) { return Math.round(n * 100) / 100.0; }

    /** serverPrices: "provider/region/size" → monthly price from console.catalog (known prices only). */
    public static Map<String, Object> serverPrices(Map<String, Object> catalog) {
        Map<String, Object> out = new LinkedHashMap<>();
        if (catalog == null) return out;
        for (Map.Entry<String, Object> p : catalog.entrySet()) {
            Map<String, Object> regions = Json.asMap(p.getValue());
            if (regions == null) continue;
            for (Map.Entry<String, Object> r : regions.entrySet()) {
                Map<String, Object> picks = Json.asMap(r.getValue());
                for (String kind : new String[] {"data", "witness"}) {
                    Map<String, Object> s = Json.map(picks, kind);
                    String size = Json.str(s, "size");
                    Object monthly = s == null ? null : s.get("monthly");
                    if (size != null && !size.isEmpty() && monthly instanceof Number) out.put(p.getKey() + "/" + r.getKey() + "/" + size, monthly);
                }
            }
        }
        return out;
    }

    private static final Pattern AMOUNT = Pattern.compile("^\\d+([.,]\\d+)?$");

    /** parseBudget: a positive amount rounded to cents, else null. */
    public static Double parseBudget(Object v) {
        double n;
        if (v instanceof Number) n = ((Number) v).doubleValue();
        else if (v instanceof String && AMOUNT.matcher(((String) v).trim()).matches()) n = Double.parseDouble(((String) v).trim().replace(",", "."));
        else return null;
        return !Double.isNaN(n) && !Double.isInfinite(n) && n > 0 ? r2(n) : null;
    }
}
