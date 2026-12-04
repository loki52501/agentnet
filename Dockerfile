FROM node:22-bookworm-slim

RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ openssl \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .

ENV PORT=7860 \
    DATABASE_PATH=/tmp/agentnet.db
EXPOSE 7860
CMD ["sh", "scripts/docker-start.sh"]
