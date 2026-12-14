FROM node:22-alpine
WORKDIR /app
COPY package.json server.js multiplayer.js robloxfetch.js backup.js ./
COPY rbxconv ./rbxconv
COPY public ./public
COPY samples ./samples
ENV NODE_ENV=production \
    DATA_DIR=/data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:${PORT:-3000}/healthz || exit 1
CMD ["node", "server.js"]
