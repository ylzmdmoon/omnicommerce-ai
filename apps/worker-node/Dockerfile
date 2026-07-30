FROM node:22.23.1-alpine AS build
WORKDIR /workspace
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json eslint.config.mjs ./
COPY apps/worker-node/package.json apps/worker-node/package.json
COPY packages/assets/package.json packages/assets/package.json
COPY packages/config/package.json packages/config/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/database/package.json packages/database/package.json
COPY packages/observability/package.json packages/observability/package.json
COPY prisma prisma
RUN pnpm install --frozen-lockfile
COPY apps/worker-node apps/worker-node
COPY packages packages
RUN pnpm --filter @omnicommerce/database db:generate
RUN pnpm --filter @omnicommerce/worker-node build

FROM node:22.23.1-alpine AS runtime
WORKDIR /workspace
ENV NODE_ENV=production
COPY --chown=node:node --from=build /workspace /workspace
USER node
CMD ["node", "apps/worker-node/dist/main.js"]
