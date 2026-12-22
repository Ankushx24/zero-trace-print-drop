# Stage 1: Build static Vite bundle
FROM node:22-alpine AS builder

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

COPY index.html vite.config.js ./
COPY src ./src

# Empty default makes client fall back to same-origin ws(s)://<host>/ws via Nginx.
ARG VITE_SIGNALING_URL=""
ARG VITE_TURN_URL=""
ARG VITE_TURN_USERNAME=""
ARG VITE_TURN_CREDENTIAL=""

ENV VITE_SIGNALING_URL=${VITE_SIGNALING_URL} \
    VITE_TURN_URL=${VITE_TURN_URL} \
    VITE_TURN_USERNAME=${VITE_TURN_USERNAME} \
    VITE_TURN_CREDENTIAL=${VITE_TURN_CREDENTIAL}

RUN npm run build

# Stage 2: Serve static assets and reverse-proxy signaling via Nginx
FROM nginx:alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1:80/ >/dev/null || exit 1

CMD ["nginx", "-g", "daemon off;"]
