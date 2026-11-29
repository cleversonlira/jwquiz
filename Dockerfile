FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY server.js questions.json ./
COPY lib ./lib
COPY public ./public
COPY private ./private
# O volume nomeado herda o dono desta pasta, então o usuário node consegue gravar as perguntas.
RUN mkdir -p /dados && chown node:node /dados
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:3000/ >/dev/null || exit 1
CMD ["node", "server.js"]
