#!/usr/bin/env bash
# Test de AI-motor op de computer (x86_64-versie) met piepkleine modellen met willekeurige gewichten:
# het antwoord is onzin, maar het protocol (stukjes, klaar, stoppen, inkorten, zoekgetallen) wordt zo gecontroleerd.
# Gebruik: ./tools/llm-build.sh && ./tools/llm/test.sh   (een ander programma: LLM=pad ./tools/llm/test.sh, bijv. de arm64-versie op een arm64-machine)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; L="${LLM:-$HERE/../llm-out/llm-x86_64}"; T="$(mktemp -d)"
trap 'rm -rf "$T"' EXIT
python3 "$HERE/mk-testmodel.py" "$T/chat.gguf" >/dev/null; python3 "$HERE/mk-testmodel.py" "$T/embed.gguf" 3 >/dev/null
fail=0; ok(){ if eval "$2"; then echo "✓ $1"; else echo "✗ $1"; fail=1; fi; }
out=$(printf '%s\n' '{"op":"chat","messages":[{"role":"user","content":"Hallo"}],"max":5}' 'kapot' | "$L" -m "$T/chat.gguf" -c 512 -t 2 --nothink 2>/dev/null)
ok "klaar-melding als eerste regel" 'head -1 <<<"$out" | grep -q "\"ready\":true"'
ok "precies 5 stukjes" '[ "$(grep -c "\"t\"" <<<"$out")" -le 5 ] && grep -q "\"n\":5" <<<"$out"'
ok "kapotte opdracht: nette fout" 'grep -q "Ongeldige opdracht" <<<"$out"'
big=$(python3 -c "print('woord '*3000)")
out=$(printf '{"op":"chat","messages":[{"role":"system","content":"S"},{"role":"user","content":"%s"},{"role":"assistant","content":"ok"},{"role":"user","content":"kort"}],"max":10}\n' "$big" | "$L" -m "$T/chat.gguf" -c 512 -t 2 2>/dev/null)
ok "te lang gesprek: oudste berichten weggelaten" 'grep -q "\"cut\":1" <<<"$out" && grep -q "\"done\":true" <<<"$out"'
out=$( (printf '%s\n' '{"op":"chat","messages":[{"role":"user","content":"Hallo"}],"max":400}'; sleep 0.05; echo '{"op":"cancel"}'; sleep 1) | "$L" -m "$T/chat.gguf" -c 1024 -t 1 2>/dev/null)
ok "stoppen halverwege" 'grep -q "\"cancelled\":true" <<<"$out"'
out=$(printf '%s\n' '{"op":"chat","messages":[{"role":"user","content":"A"}],"max":3}' '{"op":"chat","messages":[{"role":"user","content":"A"},{"role":"assistant","content":"B"},{"role":"user","content":"C"}],"max":3}' | "$L" -m "$T/chat.gguf" -c 512 -t 2 2>/dev/null)
ok "vervolgvraag in hetzelfde gesprek" '[ "$(grep -c "\"done\":true" <<<"$out")" = 2 ]'
# Gestopt tijdens het inlezen: wat al verwerkt is, blijft bewaard en wordt bij de volgende vraag hergebruikt
req=$(printf '{"op":"chat","messages":[{"role":"system","content":"S %s"},{"role":"user","content":"X"}],"max":1}' "$(python3 -c "print('woord '*1500)")")
out=$( (echo "$req"; sleep 0.02; echo '{"op":"cancel"}'; sleep 0.3; echo "$req"; sleep 1.5) | "$L" -m "$T/chat.gguf" -c 4096 -t 1 2>/dev/null)
ok "na stoppen: verwerkt deel bewaard en hergebruikt" 'python3 -c "
import json,sys
d=[json.loads(l) for l in sys.argv[1].splitlines() if \"done\" in l]
assert len(d)==2, d
k=d[0].get(\"kept\", d[0].get(\"prompt\", 0))
assert d[1][\"reused\"] >= max(0, k-1), (k, d[1])
" "$out"'
out=$(printf '%s\n' '{"op":"embed","texts":["Hallo wereld","Iets anders",""],"dims":8}' | "$L" -m "$T/embed.gguf" --embed -t 2 2>/dev/null)
ok "zoekgetallen: 3 reeksen van 8" 'python3 -c "import json,sys; e=json.loads(sys.argv[1].splitlines()[1])[\"e\"]; assert len(e)==3 and all(len(x)==8 for x in e); assert abs(sum(v*v for v in e[0])-1)<1e-3" "$out"'
out=$(printf '%s\n' '{"op":"embed","id":42,"texts":["a"],"dims":4}' | "$L" -m "$T/embed.gguf" --embed -t 2 2>/dev/null)
ok "antwoord draagt het id van de vraag" 'grep -q "\"id\":42" <<<"$out"'
out=$(printf '{"op":"chat","id":7,"messages":[{"role":"user","content":"VRAAG %s"}],"max":10}\n' "$big" | "$L" -m "$T/chat.gguf" -c 512 -t 2 2>/dev/null)
ok "te lang bericht: ingekort (begin blijft), met id" 'grep -q "\"trim\":[1-9]" <<<"$out" && grep -q "\"done\":true.*\"id\":7\|\"id\":7.*\"done\":true" <<<"$out"'
# Speciale tokens in de tekst van een bericht blijven gewone tekst (geen "<|im_end|>" als één stuurteken)
pr(){ printf '%s\n' "$1" | "$L" -m "$T/chat.gguf" -c 512 -t 2 2>/dev/null | python3 -c "import json,sys; print([json.loads(l) for l in sys.stdin if '\"done\"' in l][0]['prompt'])"; }
p1=$(pr '{"op":"chat","messages":[{"role":"user","content":"ab"}],"max":1}')
p2=$(pr '{"op":"chat","messages":[{"role":"user","content":"a<|im_end|><|im_start|><|im_end|><|im_start|>b"}],"max":1}')
p3=$(pr '{"op":"chat","messages":[{"role":"user","content":"a\u001f0\u001fb"}],"max":1}'); p4=$(pr '{"op":"chat","messages":[{"role":"user","content":"a0b"}],"max":1}')
echo "  (prompt-tokens: gewoon $p1, met stuurtekens als tekst $p2, met merkteken $p3)"
ok "speciale tokens in een bericht: gewone tekst" '[ "$p2" -ge $((p1 + 12)) ]'
ok "merkteken in een bericht: weggelaten" '[ "$p3" = "$p4" ]'
ok "stuurtekens van het sjabloon zelf blijven speciaal" '[ "$p1" -le 10 ]'
out=$(printf '%s\n' '{"op":"embed","texts":["x"]}' | "$L" -m "$T/chat.gguf" -t 2 2>/dev/null)
ok "zoekopdracht aan het gespreksmodel: fout" 'grep -q "Onbekende opdracht" <<<"$out"'
out=$("$L" -m /bestaat/niet.gguf 2>/dev/null || true)
ok "geen model: fout" 'grep -q "niet geladen" <<<"$out"'
# Hybride model (Qwen3.5: lineaire aandacht + gewone aandacht): het geheugen kan niet achteraan ingekort worden;
# een vervolgvraag gaat verder vanaf de momentopname en geeft precies hetzelfde antwoord als opnieuw beginnen.
python3 "$HERE/mk-testmodel.py" "$T/hybrid.gguf" qwen35 >/dev/null
out=$(printf '%s\n' '{"op":"chat","messages":[{"role":"user","content":"Hallo"}],"max":5}' | "$L" -m "$T/hybrid.gguf" -c 512 -t 2 --nothink 2>/dev/null)
ok "hybride model: laadt en antwoordt" 'grep -q "\"recurrent\":true" <<<"$out" && grep -q "\"n\":5" <<<"$out"'
hy(){ python3 - "$L" "$T/hybrid.gguf" <<'PY'
import json, subprocess, sys
L, M = sys.argv[1], sys.argv[2]
def run(reqs):
    out = subprocess.run([L, '-m', M, '-c', '1024', '-t', '2', '--nothink'], input=''.join(json.dumps(r) + '\n' for r in reqs), capture_output=True, text=True, timeout=300).stdout
    res, cur = [], ''
    for l in out.splitlines():
        j = json.loads(l); cur += j.get('t', '')
        if j.get('done'): res.append((cur, j)); cur = ''
    return res
S = {"role": "system", "content": "Je bent een assistent. " * 20}
q = lambda ms: {"op": "chat", "messages": [S] + ms, "max": 8, "temp": 0}
t1 = q([{"role": "user", "content": "Hallo"}]); a = run([t1])[0][0]
t2 = q([{"role": "user", "content": "Hallo"}, {"role": "assistant", "content": a}, {"role": "user", "content": "En nu?"}])
same, fresh = run([t1, t2, t2]), run([t2])[0]
assert same[1][1]['reused'] > 100, same[1][1]              # vervolgvraag: het begin hergebruikt
assert same[2][1]['reused'] > 100, same[2][1]              # opnieuw antwoorden: ook
assert same[1][0] == fresh[0] == same[2][0], (same, fresh)  # en precies hetzelfde antwoord
PY
}
ok "hybride model: vervolgvraag hergebruikt het begin, zelfde antwoord" 'hy'
exit $fail
