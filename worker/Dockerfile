FROM node:20-bookworm-slim

ARG TARGETARCH

RUN apt-get update && apt-get install -y --no-install-recommends \
    ffmpeg \
    curl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# Téléchargement du binaire officiel Shaka Packager (x64 ou arm64)
RUN ARCH=$([ "$TARGETARCH" = "arm64" ] && echo "arm64" || echo "x64") && \
    curl -fsSL "https://github.com/shaka-project/shaka-packager/releases/download/v3.2.0/packager-linux-${ARCH}" -o /usr/local/bin/packager && \
    chmod +x /usr/local/bin/packager

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev

COPY src ./src

RUN mkdir -p /tmp/vod-jobs /tmp/uploads

EXPOSE 3001

CMD ["node", "src/index.js"]
