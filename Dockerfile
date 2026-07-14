FROM node:20-slim
WORKDIR /app
COPY package*.json ./
RUN npm install --no-audit --no-fund
COPY . .
ENV MODE=mock MOCK_SPEED=90
EXPOSE 8787
CMD ["npm", "start"]
