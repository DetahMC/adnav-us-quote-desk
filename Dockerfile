# US Quote Desk: web app + PDF (LibreOffice) + optional FedEx rates.
FROM node:22-bookworm-slim AS node

FROM ubuntu:24.04
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends libreoffice-writer-nogui fonts-liberation fonts-dejavu-core ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY --from=node /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
COPY server ./server
COPY web ./web
COPY package.json ./
ENV PORT=8080 SOFFICE_PATH=/usr/bin/soffice HOME=/tmp
EXPOSE 8080
USER ubuntu
CMD ["node", "server/server.js"]
