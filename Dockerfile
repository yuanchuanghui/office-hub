FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev
COPY backend ./backend
COPY shared ./shared
COPY scripts ./scripts
ENV NODE_ENV=production PORT=8787 DATA_DIR=/data DB_DRIVER=mysql
RUN mkdir -p /data /logs && chown -R node:node /app /data /logs
USER node
EXPOSE 8787
VOLUME ["/data", "/logs"]
CMD ["node", "backend/server.js"]
