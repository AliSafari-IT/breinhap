FROM node:24-alpine
ENV NODE_ENV=production
WORKDIR /apps
COPY management/package.json management/package-lock.json management/
COPY management/vendor management/vendor
# no optional packages: pdf.js would load a native canvas for rendering, which extraction never does (breinhap#31)
RUN cd management && npm ci --omit=dev --omit=optional --ignore-scripts
COPY --chown=node:node management/src management/src
COPY --chown=node:node management/platform.app.json management/platform.app.json
COPY --chown=node:node site/src/theme.css site/src/demo-banner.mjs site/src/demo-banner.js site/src/demo-banner.css site/src/
COPY --chown=node:node site/public/theme.js site/public/theme.js
COPY --chown=node:node site/public/logo.svg site/public/logo.svg
COPY --chown=node:node site/public/favicon.svg site/public/favicon.ico site/public/apple-touch-icon.png site/public/
COPY --chown=node:node site/public/locale-selector.js site/public/locale-selector.css site/public/
USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s \
  CMD node -e "require('node:http').get('http://127.0.0.1:8080/readyz',{headers:{Host:'management.breinhap.com'}},r=>{r.resume();process.exitCode=r.statusCode===200?0:1}).on('error',()=>process.exit(1))"
CMD ["node", "management/src/server.mjs"]
