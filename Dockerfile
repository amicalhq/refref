# syntax=docker/dockerfile:1
#
# Images of the local RefRef stack (see docker-compose.yml). They are for a
# local run and for reading, not a hardened production setup.
#
#   workspace  The built pnpm workspace. One image runs the migration job, the
#              demo setup, core, the API, the redirect service, the Assets
#              server, and the demo store; each compose service sets its own
#              working directory and command.
#   web        nginx with the static files of the Console and the auth app.

FROM node:24-slim AS workspace
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true NEXT_TELEMETRY_DISABLED=1
# pnpm comes from the `packageManager` field of package.json.
RUN corepack enable
WORKDIR /repo
COPY . .
RUN --mount=type=cache,id=refref-pnpm-store,target=/pnpm/store \
    pnpm config set store-dir /pnpm/store && \
    pnpm install --frozen-lockfile

# The browser reaches every service on localhost, so the browser builds keep
# their defaults (see the `.env.example` of apps/webapp and apps/auth). The
# browser bundles of the Assets server call this API when a page names none.
ARG VITE_REFREF_API_ENDPOINT=http://localhost:3001
ENV VITE_REFREF_API_ENDPOINT=$VITE_REFREF_API_ENDPOINT
# The Turborepo cache keeps the outputs of unchanged packages between image
# builds. The Assets server gets the production bundles of the landing script
# and the Widget (`build:release` builds both packages for production).
RUN --mount=type=cache,id=refref-turbo,target=/repo/.turbo/cache \
    pnpm turbo run build --filter='!@refref/assets' && \
    pnpm -F @refref/assets build:release

FROM nginx:1-alpine AS web
COPY docker/nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=workspace /repo/apps/webapp/dist /usr/share/nginx/html/console
COPY --from=workspace /repo/apps/auth/dist /usr/share/nginx/html/auth
