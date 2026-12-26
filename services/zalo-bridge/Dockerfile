FROM node:22-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts --omit=dev
COPY index.js ./
USER node
EXPOSE 8090
CMD ["node", "index.js"]
