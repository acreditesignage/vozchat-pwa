FROM node:22-alpine AS runtime
RUN apk add --no-cache ffmpeg

FROM runtime AS build
WORKDIR /app
COPY package.json ./
COPY server.js evangelho-*.js ./
COPY evangelho-assets ./evangelho-assets
COPY public ./public
COPY tests ./tests
RUN npm install --omit=dev

FROM runtime
WORKDIR /app
COPY --from=build /app/package.json /app/server.js /app/evangelho-*.js ./
COPY --from=build /app/evangelho-assets ./evangelho-assets
COPY --from=build /app/public ./public
COPY --from=build /app/node_modules ./node_modules
ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "server.js"]
