FROM node:22.23.1-alpine AS build
WORKDIR /workspace
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json eslint.config.mjs ./
COPY apps/api/package.json apps/api/package.json
COPY packages/assets/package.json packages/assets/package.json
COPY packages/config/package.json packages/config/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/database/package.json packages/database/package.json
COPY packages/observability/package.json packages/observability/package.json
COPY packages/test-fixtures/package.json packages/test-fixtures/package.json
COPY prisma prisma
RUN pnpm install --frozen-lockfile
COPY apps/api apps/api
COPY packages packages
COPY scripts/runtime/prepare-api-runtime-workspaces.mjs scripts/runtime/prepare-api-runtime-workspaces.mjs
RUN pnpm --filter @omnicommerce/contracts build
RUN pnpm --filter @omnicommerce/config build
RUN pnpm --filter @omnicommerce/observability build
RUN pnpm --filter @omnicommerce/assets build
RUN pnpm --filter @omnicommerce/database db:generate
RUN pnpm --filter @omnicommerce/database build
RUN pnpm --filter @omnicommerce/api build

FROM node:22.23.1-alpine AS runtime
WORKDIR /workspace
ENV NODE_ENV=production
RUN corepack enable
COPY --chown=node:node --from=build /workspace /workspace
RUN node scripts/runtime/prepare-api-runtime-workspaces.mjs
USER node
CMD ["node", "apps/api/dist/main.js"]
