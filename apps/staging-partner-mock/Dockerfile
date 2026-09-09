FROM node:22.23.1-alpine AS build
WORKDIR /workspace
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json eslint.config.mjs ./
COPY apps/staging-partner-mock/package.json apps/staging-partner-mock/package.json
RUN pnpm install --frozen-lockfile
COPY apps/staging-partner-mock apps/staging-partner-mock
RUN pnpm --filter @omnicommerce/staging-partner-mock build

FROM node:22.23.1-alpine AS runtime
WORKDIR /workspace
ENV NODE_ENV=production
COPY --chown=node:node --from=build /workspace /workspace
RUN mkdir -p /var/lib/cw005a-partner/state \
  && chown node:node /var/lib/cw005a-partner/state \
  && chmod 0700 /var/lib/cw005a-partner/state
USER node
CMD ["node", "apps/staging-partner-mock/dist/main.js"]
