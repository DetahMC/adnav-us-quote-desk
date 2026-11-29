# US Quote Desk: web app + optional PDF (LibreOffice) and FedEx rate features.
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends libreoffice-writer-nogui fonts-liberation fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY server ./server
COPY web ./web
COPY package.json ./
ENV PORT=8080 SOFFICE_PATH=/usr/bin/soffice
EXPOSE 8080
USER node
CMD ["node", "server/server.js"]
