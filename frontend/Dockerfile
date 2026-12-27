FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS build
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY frontend/ ./
# 1 adds the design previews with sample data. Production builds leave them out.
ARG VITE_PREVIEW=0
RUN VITE_PREVIEW=$VITE_PREVIEW npx vite build

FROM nginxinc/nginx-unprivileged:1.29-alpine@sha256:0c79d56aee561a1d81c63f00eee5fb5fe29279560cdc55e91425133104c7fbe6 AS base
USER root
RUN rm -f /etc/nginx/conf.d/*
COPY deploy/nginx/snippets /etc/nginx/snippets
COPY --from=build /web/dist /usr/share/nginx/html
USER 101

FROM base AS local
COPY deploy/nginx/local.conf /etc/nginx/conf.d/default.conf

FROM base AS production
COPY deploy/nginx/production.conf /etc/nginx/conf.d/default.conf
