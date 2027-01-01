FROM node:24-alpine AS build
WORKDIR /apps
COPY site/src/theme.css site/src/demo-banner.mjs site/src/demo-banner.js site/src/demo-banner.css site/src/
COPY site/public/logo.svg site/public/favicon.svg site/public/favicon.ico site/public/apple-touch-icon.png site/public/icon-192.png site/public/icon-512.png site/public/theme.js site/public/locale-selector.js site/public/locale-selector.css site/public/
COPY web/package.json web/package.json
COPY web/src web/src
COPY web/narration web/narration
RUN node web/src/build.mjs

FROM nginxinc/nginx-unprivileged:1.29-alpine
COPY web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /apps/web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s \
  CMD wget -qO- http://127.0.0.1:8080/healthz >/dev/null || exit 1
