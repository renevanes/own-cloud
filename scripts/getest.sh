#!/usr/bin/env bash
# Niet dubbel testen (keuze van Rene, 27-12-2026): een uitgave slaat een proef over als precies dezelfde code die proef al bij het
# voorstel doorstond. "Dezelfde code" is elk bestand, behalve het versienummer en de beschreven wijzigingen.
#   getest.sh afdruk [commit]   de vingerafdruk van de code
#   getest.sh onthoud <proef>   zet bij het voorstel dat deze code de proef doorstond (nodig: VOORSTEL, de laatste commit ervan)
#   getest.sh nodig             welke proeven een uitgave nog moet doen, als uitvoer voor ci.yml. Bij twijfel: allemaal
# Alleen de bouwstraat zelf kan zo'n vermelding zetten; een voorstel van buiten kan dat niet en telt dus nooit mee.
set -euo pipefail
afdruk() { git ls-tree -r "${1:-HEAD}" | grep -vP '\t(VERSION|changelog\.json|wijzigingen/.*)$' | sha256sum | cut -c1-64; }
vraag() { gh api "repos/$GITHUB_REPOSITORY/$1" "${@:2}"; }
case "${1:-}" in
  afdruk) afdruk "${2:-HEAD}" ;;
  onthoud) vraag "statuses/$VOORSTEL" -f state=success -f context="getest/$2" -f description="$(afdruk)" --silent ;;
  nodig)
    AF=$(afdruk); KLAAR=""
    # De commit "Versie X.Y" staat bovenop het laatst samengevoegde voorstel.
    for C in HEAD HEAD~1; do
      SHA=$(git rev-parse -q --verify "$C") || continue
      for KOP in $(vraag "commits/$SHA/pulls" --jq '.[] | select(.merged_at) | .head.sha' 2>/dev/null | grep -xE "[0-9a-f]{40}" || true); do
        KLAAR+=" $(vraag "commits/$KOP/statuses?per_page=100" --jq ".[] | select(.state == \"success\" and .description == \"$AF\" and .creator.login == \"github-actions[bot]\") | .context" | tr '\n' ' ' || true)"
      done
    done
    lijst() { local naam=$1 uit=""; shift; for D in "$@"; do [[ " $KLAAR " == *" getest/$naam-$D "* ]] || uit+="${uit:+,}\"$D\""; done; echo "[$uit]"; }
    NODE=$(lijst node lang kort); BROWSER=$(lijst browser 1 2 3); CORE=$(lijst core java)
    printf 'node=%s\nbrowser=%s\ncore=%s\n' "$NODE" "$BROWSER" "$CORE" >> "${GITHUB_OUTPUT:-/dev/stdout}"
    echo "Nog te doen: node $NODE, browser $BROWSER, Java-kern $CORE" >&2 ;;
  *) sed -n '2,8p' "$0" >&2; exit 2 ;;
esac
