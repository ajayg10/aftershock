FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/demo-app/package.json ./packages/demo-app/
COPY packages/integrations/package.json ./packages/integrations/
COPY packages/chaos-engine/package.json ./packages/chaos-engine/
COPY packages/control-api/package.json ./packages/control-api/

RUN npm ci --omit=dev --ignore-scripts --workspace=@aftershock/shared --workspace=@aftershock/demo-app --include-workspace-root=false \
  && chown -R node:node /app

COPY --chown=node:node packages/shared/dist ./packages/shared/dist
COPY --chown=node:node packages/demo-app/dist ./packages/demo-app/dist

USER node
