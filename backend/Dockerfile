# Image chạy backend NestJS + Prisma. Dùng cho Render và docker-compose.yml ở gốc repo.

# ---------- Giai đoạn 1: build ----------
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npx prisma generate && npm run build

# ---------- Giai đoạn 2: chạy ----------
FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production

# Giữ cả devDependencies vì lệnh khởi động cần Prisma CLI để chạy migration.
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/prisma ./prisma
COPY --from=build /app/src/generated ./src/generated
COPY --from=build /app/prisma7.config.ts ./prisma7.config.ts
COPY --from=build /app/package.json ./package.json

EXPOSE 3000

# Áp các migration còn thiếu vào database rồi mới chạy server.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main"]
