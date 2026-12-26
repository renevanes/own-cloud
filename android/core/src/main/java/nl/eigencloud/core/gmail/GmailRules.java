package nl.eigencloud.core.gmail;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

import nl.eigencloud.core.Json;

/**
 * Mail rules for "Gmail op deze telefoon", with the same meaning as in the cloud (src/mail/regels.ts): all conditions must
 * match; the first matching rule that moves decides the folder, labels/read/star of every matching rule add up.
 * The phone applies them to new inbox mail during a sync, so they only run while the phone is on and online.
 */
final class GmailRules {
    private GmailRules() {}

    static final int MAX = 100;
    private static final String KEY = "rules";
    private static final List<String> FIELDS = Arrays.asList("from", "to", "subject", "body", "attachment");
    private static final List<String> MOVES = Arrays.asList("inbox", "archive", "spam", "trash");

    static final class Rule {
        String id;
        /** {field, pattern} */
        final List<String[]> conditions = new ArrayList<>();
        /** Null: does not move. "inbox": stays in the inbox, whatever later rules say. */
        String folder;
        String label;
        boolean read, star;

        Map<String, Object> toJson() {
            List<Object> c = new ArrayList<>();
            for (String[] x : conditions) c.add(Json.obj("field", x[0], "pattern", x[1]));
            return Json.obj("id", id, "conditions", c, "folder", folder, "label", label, "read", read, "star", star);
        }
    }

    static final class Outcome {
        String folder;
        final Set<String> labels = new LinkedHashSet<>();
        boolean read, star, matched;
    }

    /** What is not in the headers; only asked when a rule needs it and its other conditions match. */
    interface Content {
        String text() throws IOException;

        boolean attachment() throws IOException;
    }

    static List<Rule> load(GmailStore store) {
        List<Rule> out = new ArrayList<>();
        List<Object> list = Json.listAt(store.json(KEY), "list");
        if (list != null) for (Object o : list) out.add(read(Json.asMap(o)));
        return out;
    }

    static void save(GmailStore store, List<Rule> rules) {
        List<Object> l = new ArrayList<>();
        for (Rule r : rules) l.add(r.toJson());
        store.putJson(KEY, Json.obj("list", l));
    }

    private static Rule read(Map<String, Object> j) {
        Rule r = new Rule();
        r.id = Json.str(j, "id");
        List<Object> cs = Json.listAt(j, "conditions");
        if (cs != null) {
            for (Object o : cs) {
                Map<String, Object> c = Json.asMap(o);
                String field = Json.str(c, "field"), pattern = Json.str(c, "pattern");
                if (!FIELDS.contains(field)) throw new IllegalArgumentException("Onbekende voorwaarde");
                pattern = field.equals("attachment") ? "1" : pattern == null ? "" : pattern.trim();
                if (!pattern.isEmpty()) r.conditions.add(new String[]{field, pattern});
            }
        }
        String folder = Json.str(j, "folder"), label = Json.str(j, "label");
        r.folder = folder == null || folder.isEmpty() ? null : folder;
        r.label = label == null || label.trim().isEmpty() ? null : label.trim();
        r.read = Boolean.TRUE.equals(j.get("read"));
        r.star = Boolean.TRUE.equals(j.get("star"));
        return r;
    }

    /** From the screen; throws with a message for the user. */
    static Rule parse(Map<String, Object> j) {
        Rule r = read(j);
        if (r.conditions.isEmpty()) throw new IllegalArgumentException("Vul in op welke mail de regel let");
        for (String[] c : r.conditions) if (c[1].length() > 200) throw new IllegalArgumentException("Deze voorwaarde is te lang");
        if (r.folder != null && !MOVES.contains(r.folder)) throw new IllegalArgumentException("Waarheen?");
        if (r.label != null && (r.label.startsWith("\\") || r.label.length() > 100)) throw new IllegalArgumentException("Kies een andere naam voor het label");
        if (r.folder == null && r.label == null && !r.read && !r.star) throw new IllegalArgumentException("Kies wat er met de mail moet gebeuren");
        return r;
    }

    static Outcome judge(List<Rule> rules, GmailStore.Msg m, Content content) throws IOException {
        Outcome o = new Outcome();
        for (Rule r : rules) {
            if (!matches(r, m, content)) continue;
            o.matched = true;
            if (o.folder == null) o.folder = r.folder;
            if (r.label != null) o.labels.add(r.label);
            o.read |= r.read;
            o.star |= r.star;
        }
        return o;
    }

    private static boolean matches(Rule r, GmailStore.Msg m, Content content) throws IOException {
        if (r.conditions.isEmpty()) return false;
        for (String[] c : r.conditions) {
            if (c[0].equals("from") && !contains(m.fromName + " <" + m.fromAddr + ">", c[1])) return false;
            if (c[0].equals("to") && !contains(m.to + ", " + m.cc, c[1])) return false;
            if (c[0].equals("subject") && !contains(m.subject, c[1])) return false;
        }
        for (String[] c : r.conditions) {
            if (c[0].equals("body") && !contains(content.text(), c[1])) return false;
            if (c[0].equals("attachment") && !content.attachment()) return false;
        }
        return true;
    }

    private static boolean contains(String s, String pattern) { return s.toLowerCase(Locale.ROOT).contains(pattern.toLowerCase(Locale.ROOT)); }
}
