# Spraak naar tekst

Voor Gesprekken uitschrijven (`src/persoonlijk/uitschrijven`), alleen op de server.

- `modellen.json`: welke modellen we aanbieden, met grootte, SHA-256 en het geheugen (MB) dat vrij moet zijn (`geheugen`) en dat de
  server in totaal hoort te hebben (`totaal`). Het is Whisper van OpenAI, omgezet voor whisper.cpp. De server haalt het gekozen model zelf op
  en weigert elk ander bestand. De namen en uitleg staan in `web/uitbreidingen/uitschrijven.js`.
- `whisper-x64`, `whisper-arm64`: whisper-cli van [whisper.cpp](https://github.com/ggml-org/whisper.cpp) (MIT, dezelfde tekst als
  `motor/licenties/llama.cpp.txt`), gemaakt met `bouw.sh`; de controlegetallen staan in `SHA256SUMS`.
- De workflow **Uitschrijf-proef** meet fouten, snelheid en geheugen met Nederlandse spraak.

Voor tests: `EIGEN_SPRAAK_MOTOR` (ander programma) en `EIGEN_AI_BRON` (andere plek dan huggingface.co).
