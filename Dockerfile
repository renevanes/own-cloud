FROM node:26-trixie-slim AS build
# Bouwgereedschap voor native modules (better-sqlite3, sharp) als er geen kant-en-klare binary is.
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev
# Gezichtsherkenning: alleen de CPU-bibliotheek voor dit platform houden (zonder CUDA/Windows/macOS scheelt ruim 500 MB)
# en de twee modellen ophalen (gecontroleerd op SHA-256).
COPY scripts/face-models.mjs ./scripts/
RUN ORT=node_modules/onnxruntime-node/bin/napi-v6 && ARCH=$(node -p process.arch) \
  && find "$ORT" -mindepth 1 -maxdepth 1 ! -name linux -exec rm -rf {} + \
  && find "$ORT/linux" -mindepth 1 -maxdepth 1 ! -name "$ARCH" -exec rm -rf {} + \
  && rm -f "$ORT/linux/$ARCH"/libonnxruntime_providers_cuda.so "$ORT/linux/$ARCH"/libonnxruntime_providers_tensorrt.so \
  && node scripts/face-models.mjs models

# Freshclam (de lijst met virussen) stopt als het zijn groepen niet mag wisselen, en in de afgesloten container van een server mag niemand dat (src/virus/clamav.ts).
# Het hok voor de browser van webtaken (hulp/hok.c).
COPY hulp ./hulp
RUN gcc -O2 -Wall -Wextra -Werror -o hulp/hok hulp/hok.c && echo 'int initgroups(const char *naam, unsigned groep) { (void)naam; (void)groep; return 0; }' | gcc -shared -fPIC -O2 -x c - -o hulp/groepen.so

FROM node:26-trixie-slim
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ffmpeg libheif-examples libheif-plugin-libde265 poppler-utils tesseract-ocr tesseract-ocr-eng tesseract-ocr-nld clamav-daemon clamav-freshclam ca-certificates && rm -rf /var/lib/apt/lists/*
# De browser zonder scherm voor webtaken (src/webtaken). Draait alleen tijdens een taak.
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends chromium-headless-shell fonts-liberation && rm -rf /var/lib/apt/lists/* && test -x /usr/bin/chromium-headless-shell
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/models ./models
COPY --from=build /app/hulp ./hulp
COPY package.json LICENSE changelog.json ./
# De AI-motor voor de assistent (motor/LEESMIJ.md); het model zelf haalt de server pas op als je hem aanzet
COPY motor ./motor
# Spraak naar tekst (spraak/LEESMIJ.md)
COPY spraak ./spraak
COPY kern/ai-modellen.json ./kern/
COPY web ./web
COPY apps ./apps
# Het deel dat op een kastje thuis buiten de container draait (kastje/LEESMIJ.md)
COPY kastje/host ./kastje/host
COPY stijlen ./stijlen
COPY web-dienst ./web-dienst
COPY taal ./taal
# Android-app voor de eerste installatie vanaf je eigen cloud (door de CI gevuld; leeg = geen download)
COPY app-dist ./app-dist
# Versie (de CI geeft "<package.json-versie>.<bouwnummer>" mee); servers vergelijken hiermee voor updates.
ARG EIGEN_VERSION=dev
LABEL org.opencontainers.image.version=$EIGEN_VERSION
ENV NODE_ENV=production DATA_DIR=/data EIGEN_VERSION=$EIGEN_VERSION
VOLUME /data
EXPOSE 3000 2525 7946
CMD ["node", "dist/main.js"]
