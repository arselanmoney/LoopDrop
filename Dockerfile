FROM node:24-bookworm-slim

RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --chown=node:node package.json server.mjs sample.mp4 ./
COPY --chown=node:node public/ public/
COPY --chown=node:node lib/ lib/
COPY --chown=node:node test/ test/
RUN mkdir /app/data && chown node:node /app/data
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3210
USER node
EXPOSE 3210
HEALTHCHECK --interval=30s --timeout=6s --start-period=8s --retries=3 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:3210/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server.mjs"]
