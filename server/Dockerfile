# NusaBI untuk tim. Dirakit dari akar repositori: docker build -f server/Dockerfile -t nusabi-server .
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/package-lock.json server/
RUN npm ci --no-audit --no-fund && npm ci --prefix server --omit=dev --no-audit --no-fund
COPY . .
RUN npm run build && npm run build --prefix server && node server/example/prepare.mjs /example

FROM node:22-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/dist dist
COPY --from=build /app/server/package.json server/
COPY --from=build /app/server/node_modules server/node_modules
COPY --from=build /app/server/dist server/dist
COPY --from=build /example/penjualan.nusabi.json example/
# Laporan, data, dan akun disimpan di /data, jadi folder itu yang perlu dicadangkan.
RUN mkdir /data && chown node /data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK CMD node -e "fetch('http://localhost:8080/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "server/dist/main.js", "/settings/nusabi-server.json"]
