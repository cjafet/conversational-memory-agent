# better-sqlite3 compiles a native addon on install; these build tools cover
# platforms without a prebuilt binary available.
FROM node:20-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm install

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:20-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm install --omit=dev

COPY --from=build /app/dist ./dist

# Mount a persistent volume at /app/data on Railway/Render so memory.db
# survives redeploys.
RUN mkdir -p /app/data
ENV DB_PATH=/app/data/memory.db
ENV PORT=8000

# Ollama does not run in this container — there's no local model server to
# talk to on Railway/Render. Deploy with EMBEDDING_PROVIDER=gemini (set as
# an env var in the dashboard) so embeddings come from the hosted Gemini
# API instead. See README's "Deploying" section for why.
ENV EMBEDDING_PROVIDER=gemini

EXPOSE 8000
CMD ["node", "dist/index.js"]
