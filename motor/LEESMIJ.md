# De AI-motor

De assistent draait op eigen taalmodellen, op je server (`src/assistent`) en op je telefoon (`Assistent.java`, `AiMotor.java`).
Beide gebruiken dezelfde motor: `llm.cpp`, een klein programma rond [llama.cpp](https://github.com/ggml-org/llama.cpp),
overgenomen uit René Tools. Het leest opdrachten van stdin en schrijft antwoorden naar stdout, één JSON-regel per bericht.
Er is geen poort en geen netwerk.

| Bestand | Wat |
|---|---|
| `llm.cpp` | de motor (het protocol staat bovenin) |
| `bouw.sh` | bouwt `jni/arm64-v8a/libllm.so` (telefoon en arm-server) en `linux-x64/llm` (gewone server) en werkt `SHA256SUMS` bij |
| `test.sh` | test de motor met kleine nepmodellen (`mk-testmodel.py`) |
| `proef.mjs` | vragen aan een echt model, met snelheid en geheugen; draait in de CI (`.github/workflows/ai-proef.yml`) |
| `modellen.json` | welke modellen we aanbieden (naam, uitleg, geheugen), voor server en app samen; `model` is de sleutel in `kern/ai-modellen.json` |
| `licenties/` | llama.cpp en musl; gaan mee in de app |

**Een model toevoegen of vervangen:** het bestand (vaste commit, grootte, SHA-256) staat in `kern/ai-modellen.json`, de lijst die we
delen met René Tools. Daar kijkt een wekelijkse controle of er iets nieuwers is; hier bouwen we die niet na. Een nieuw model
komt dus met een nieuwe kopie van de kern (AGENTS.md). Zet het daarna in `modellen.json` als **nieuwe** regel met een eigen `id`, direct onder het
model dat het opvolgt. Wijzig nooit het bestand van een bestaande `id`: wie het heeft, zou zijn model kwijt zijn. De rest gaat vanzelf: het
oude model verdwijnt uit de keuze voor wie het niet heeft, wie het gebruikt krijgt een bericht (server) of ziet het in de
app, en het oude blijft antwoorden tot het nieuwe klaarstaat. `test/assistent-modellen.test.ts` faalt als een opvolger hier nog ontbreekt.

Server en app weigeren elk ander bestand. `geheugen` is het vrije geheugen (MB) dat nodig is om te starten,
`totaal` het geheugen dat een toestel minstens heeft, `kernen` vanaf hoeveel kernen we het op een server aanraden. Meet dat met de
AI-proef. Een model met `zelfKiezen` raadt de app nooit zelf aan.

**Een nieuwe versie van llama.cpp:** pas `TAG` en `COMMIT` aan in `bouw.sh`, bouw, draai `test.sh` en zet de programma's en
`SHA256SUMS` samen in één wijziging.

Voor tests: `EIGEN_AI_MOTOR` (ander programma) en `EIGEN_AI_BRON` (andere plek dan huggingface.co).

## Foto's zoeken op inhoud

`fotozoeken.json` is het model achter het zoeken in foto's (`src/photos/inhoud`); de workflow **Fotozoek-proef** meet het met echte
foto's en op een server van 1 kern en 700 MB. Neem de kleine versie (`quantized`): de andere passen niet op 2 GB. Die kleine versie is
zwak in Nederlands, daarom zet `src/photos/inhoud/woorden.ts` gewone woorden eerst om naar Engels. Een ander model krijgt een eigen
`id`; de foto's worden dan vanzelf opnieuw bekeken.

## Gesprekken uitschrijven

`uitschrijven.json` zijn de spraakmodellen achter `src/persoonlijk/uitschrijven`: Whisper van OpenAI, omgezet voor
[whisper.cpp](https://github.com/ggml-org/whisper.cpp) (MIT, dezelfde tekst als `licenties/llama.cpp.txt`). `bouw-whisper.sh` bouwt het programma
daarvoor, `linux-x64/whisper` en `linux-arm64/whisper`, met de controlegetallen in `whisper.sha256`. Alleen de server gebruikt het; het gaat
niet mee in de app. De workflow **Uitschrijf-proef** meet snelheid, geheugen en fouten met Nederlandse spraak.

Voor tests: `EIGEN_SPRAAK_MOTOR` (ander programma).
