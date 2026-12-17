FROM node:22-alpine

ENV NODE_ENV=production

WORKDIR /app

COPY package*.json ./

RUN npm install --omit=dev

COPY src ./src
COPY migrations ./migrations

# Garantizar permisos de lectura para el usuario node
RUN chmod -R a+rX /app/src /app/migrations

USER node

EXPOSE 3000

CMD ["node", "src/index.js"]