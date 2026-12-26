FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY app ./app
COPY VERSION ./VERSION
COPY README.md ./README.md
USER node
EXPOSE 18090
CMD ["node", "app/server.js"]
