FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS build
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY frontend/ ./
# 1 adds the design previews with sample data. Production builds leave them out.
ARG VITE_PREVIEW=0
RUN VITE_PREVIEW=$VITE_PREVIEW npx vite build

FROM alpine:3.25@sha256:deacde40308b959536d03736c06b3d40e090189155a25fe244ec5c606cf9dc2e AS base
# The base image is fixed. The upgrade adds the security fixes that came out after it.
RUN apk upgrade --no-cache && apk add --no-cache nginx && rm -rf /etc/nginx/http.d /etc/nginx/modules
COPY deploy/nginx/nginx.conf /etc/nginx/nginx.conf
COPY deploy/nginx/snippets /etc/nginx/snippets
COPY --from=build /web/dist /usr/share/nginx/html
USER 101
EXPOSE 8080
STOPSIGNAL SIGQUIT
CMD ["nginx", "-g", "daemon off;"]

FROM base AS local
COPY deploy/nginx/local.conf /etc/nginx/conf.d/default.conf

FROM base AS production
COPY deploy/nginx/production.conf /etc/nginx/conf.d/default.conf
