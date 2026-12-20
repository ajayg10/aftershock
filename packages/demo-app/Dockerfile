FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json tsconfig.json ./
COPY packages/shared/package.json packages/shared/tsconfig.json ./packages/shared/
COPY packages/demo-app/package.json packages/demo-app/tsconfig.json ./packages/demo-app/
COPY packages/integrations/package.json ./packages/integrations/
COPY packages/control-api/package.json ./packages/control-api/

RUN npm ci --workspace=@aftershock/shared --workspace=@aftershock/demo-app --include-workspace-root=true

COPY packages/shared/src ./packages/shared/src
COPY packages/demo-app/src ./packages/demo-app/src

RUN ./node_modules/.bin/tsc -p packages/shared/tsconfig.json && ./node_modules/.bin/tsc -p packages/demo-app/tsconfig.json

FROM node:22-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
COPY packages/shared/package.json ./packages/shared/
COPY packages/demo-app/package.json ./packages/demo-app/
COPY packages/integrations/package.json ./packages/integrations/
COPY packages/control-api/package.json ./packages/control-api/

RUN npm ci --omit=dev --workspace=@aftershock/shared --workspace=@aftershock/demo-app --include-workspace-root=false

COPY --from=builder /app/packages/shared/dist ./packages/shared/dist
COPY --from=builder /app/packages/demo-app/dist ./packages/demo-app/dist
