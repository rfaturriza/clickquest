FROM node:24-bookworm-slim
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app
RUN npm install -g pnpm@9 && chown node:node /app
USER node
COPY --chown=node:node package.json pnpm-lock.yaml ./
RUN pnpm install --frozen-lockfile
COPY --chown=node:node . .
RUN npm run build && mkdir -p .data && touch .data/.keep
ENV NODE_ENV=production
EXPOSE 3000
USER root
RUN apt-get update && apt-get install -y --no-install-recommends gosu util-linux && rm -rf /var/lib/apt/lists/*
ENTRYPOINT ["sh","/app/docker-entrypoint.sh"]
CMD ["npm","start","--","-H","0.0.0.0"]
