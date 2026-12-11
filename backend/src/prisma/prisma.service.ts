import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { PrismaMariaDb } from '@prisma/adapter-mariadb';
import { PrismaClient } from '../generated/prisma/client';

// MySQL trên cloud (vd Aiven) bắt buộc SSL; MySQL trên máy thì không.
// - DATABASE_SSL khác "true": không dùng SSL (giữ nguyên cách chạy local).
// - Có DATABASE_SSL_CA (nội dung file ca.pem): kiểm tra chứng chỉ server theo CA đó.
// - Không có CA: vẫn mã hoá kết nối nhưng bỏ qua kiểm tra chứng chỉ.
function buildSslOption() {
  if (process.env.DATABASE_SSL !== 'true') return undefined;

  const ca = process.env.DATABASE_SSL_CA?.replace(/\\n/g, '\n');
  return ca ? { ca, rejectUnauthorized: true } : { rejectUnauthorized: false };
}

@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  constructor() {
    const adapter = new PrismaMariaDb({
      host: process.env.DATABASE_HOST,
      port: Number(process.env.DATABASE_PORT ?? 3306),
      user: process.env.DATABASE_USER,
      password: process.env.DATABASE_PASSWORD,
      database: process.env.DATABASE_NAME,
      connectionLimit: 5,
      allowPublicKeyRetrieval: true,
      ssl: buildSslOption(),
    });

    super({ adapter });
  }

  async onModuleInit() {
    await this.$connect();
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}