FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run check

FROM node:24-bookworm-slim AS runtime
ENV NODE_ENV=production \
    FORM_RELAY_ENV=production \
    FORM_RELAY_HOST=0.0.0.0 \
    FORM_RELAY_PORT=7180 \
    FORM_RELAY_STORAGE=file \
    FORM_RELAY_DATA_DIR=/app/.data
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY --from=build /app/LICENSE ./LICENSE
RUN mkdir -p /app/.data && chown -R node:node /app/.data
USER node
EXPOSE 7180
VOLUME ["/app/.data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:7180/healthz').then(r=>{if(!r.ok)process.exit(1)}).catch(()=>process.exit(1))"
CMD ["node", "dist/server/main.js"]
