# [Base Image]
FROM node:24-alpine

# [Working Directory]
WORKDIR /app

# [Dependency Installation]
COPY package.json tsconfig.json ./
RUN npm install

# [Application Source]
COPY src ./src
COPY tests ./tests
COPY public ./public
COPY .env ./

# [TypeScript Build]
RUN npx tsc

# [Runtime Configuration]
ENV PORT=3000
ENV DATA_DIR=/data/market
ENV USER_STATE_DIR=/data/user
EXPOSE 3000

# [Entry Point]
CMD ["node", "dist/src/server.js"]
