# SkipUpdate on any Linux server:
#   docker run -d --name skipupdate -p 8788:8788 -v skipupdate:/data --restart unless-stopped ghcr.io/h-niknam/skipupdate
# Everything it keeps is in /data (the database, the images and the sign-in secret), so keep that volume.
# The same server code as on Cloudflare, run by Node.js (backend/node/server.mjs). No packages to install.
FROM node:24-slim

WORKDIR /app
COPY backend/package.json backend/package.json
COPY backend/src backend/src
COPY backend/node backend/node
COPY backend/migrations backend/migrations
COPY backend/scripts backend/scripts
COPY spec/fixtures spec/fixtures
COPY cli cli
COPY panel panel

# The CLI goes in panel/cli, so people can download it from the server (the panel's AI access page).
RUN node backend/scripts/copy-files.mjs && mkdir /data && chown node:node /data

ENV NODE_ENV=production DATA_DIR=/data PORT=8788
USER node
EXPOSE 8788
VOLUME /data
HEALTHCHECK --interval=30s --timeout=5s CMD node -e "fetch('http://localhost:8788/api/session').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
CMD ["node", "--disable-warning=ExperimentalWarning", "backend/node/server.mjs"]
