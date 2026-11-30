# The BolKhata server and the web app in one image. Fly.io builds and runs it: see fly.toml.

# Stage 1: build the web app (needs the dev dependencies: Vite, TypeScript, the React plugin).
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# Stage 2: what actually runs. Only the runtime dependencies, the server code and the built app.
FROM node:24-slim
WORKDIR /app
ENV NODE_ENV=production

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# tsx runs the TypeScript directly, so the server needs its sources and the shared contract, nothing compiled.
COPY tsconfig.json ./
COPY server ./server
COPY shared ./shared
COPY --from=build /app/dist ./dist

CMD ["npm", "start"]
