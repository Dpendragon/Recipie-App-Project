// Jest setupFiles của Integration Test: chạy trước khi file test được import,
// tức là trước khi AppModule (và ConfigModule.forRoot) được nạp.
import { applyIntegrationEnv } from './env';

applyIntegrationEnv();
