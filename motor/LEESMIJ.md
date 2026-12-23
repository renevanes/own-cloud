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
| `modellen.json` | welke modellen er zijn, voor server en app samen |
| `licenties/` | llama.cpp en musl; gaan mee in de app |

**Een model toevoegen of vervangen:** zet in `modellen.json` de vaste commit, de grootte en de SHA-256 van het bestand op
Hugging Face. Server en app weigeren elk ander bestand. `geheugen` is het vrije geheugen (MB) dat nodig is om te starten,
`totaal` het geheugen dat een toestel minstens heeft, `kernen` vanaf hoeveel kernen we het op een server aanraden. Meet dat met de
AI-proef. De app kiest nooit zelf het grote model.

**Een nieuwe versie van llama.cpp:** pas `TAG` en `COMMIT` aan in `bouw.sh`, bouw, draai `test.sh` en zet de programma's en
`SHA256SUMS` samen in één wijziging.

Voor tests: `EIGEN_AI_MOTOR` (ander programma) en `EIGEN_AI_BRON` (andere plek dan huggingface.co).
