FROM node:22-alpine AS build
WORKDIR /app
COPY package.json ./
COPY server.js ./
COPY public ./public
COPY tests ./tests
RUN npm install --omit=dev

FROM node:22-alpine
WORKDIR /app
COPY --from=build /app/package.json /app/server.js ./
COPY --from=build /app/public ./public
COPY --from=build /app/node_modules ./node_modules
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "server.js"]
