FROM node:22-alpine
WORKDIR /app
ARG APP_COMMIT=
ENV NODE_ENV=production
ENV APP_COMMIT=${APP_COMMIT}
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY app ./app
COPY VERSION ./VERSION
COPY README.md ./README.md
RUN printf '%s' "${APP_COMMIT}" > ./COMMIT && mkdir -p /app/data && chown node:node /app/data
USER node
EXPOSE 18090
CMD ["node", "app/server.js"]
