FROM node:24-bookworm-slim
WORKDIR /srv/club
RUN npm install -g pnpm@10.28.2
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/recognition/package.json packages/recognition/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build
ENV HOST=0.0.0.0 PORT=3000 DATA_DIR=/srv/club/data
EXPOSE 3000
CMD ["node", "--import", "tsx", "apps/server/src/start.ts"]
