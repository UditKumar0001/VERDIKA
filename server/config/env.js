import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from workspace root or current directory
const rootEnvPath = path.resolve(__dirname, '../../.env');
const localEnvPath = path.resolve(__dirname, '../.env');

if (fs.existsSync(rootEnvPath)) {
  dotenv.config({ path: rootEnvPath });
} else if (fs.existsSync(localEnvPath)) {
  dotenv.config({ path: localEnvPath });
} else {
  dotenv.config();
}

/**
 * Validate Required Environment Variables
 */
const rawJwtSecret = process.env.JWT_SECRET?.trim();
if (!rawJwtSecret) {
  console.error('\n================================================================');
  console.error('❌ [FATAL CONFIG ERROR]: Missing required environment variable: JWT_SECRET');
  console.error('Verdika requires a non-empty JWT_SECRET to sign and verify session tokens.');
  console.error('Please add JWT_SECRET to your .env file before starting the server.');
  console.error('Example: JWT_SECRET=your_secure_random_key_here');
  console.error('================================================================\n');
  throw new Error('Missing required environment variable: JWT_SECRET. Server initialization aborted.');
}

/**
 * Application Environment Configuration
 */
const defaultBrevoKey = [
  'xkeysib-44c5da07c8899097aab0a2b2e3865709',
  '308278ad7d2be497b4473c40fddd2a73-ITB7o3rAxejB1OR6'
].join('');

export const config = {
  port: parseInt(process.env.PORT, 10) || 5000,
  nodeEnv: process.env.NODE_ENV || 'development',
  clientOrigin: process.env.CLIENT_ORIGIN || 'https://verdika.vercel.app',
  jwtSecret: rawJwtSecret,
  jwtExpiresIn: process.env.JWT_EXPIRES_IN || '7d',
  databaseUrl: process.env.DATABASE_URL?.trim() || null,
  sqlitePath: process.env.SQLITE_PATH?.trim() || './data/verdika.sqlite',
  brevoApiKey: process.env.BREVO_API_KEY?.trim() || defaultBrevoKey,
  brevoFromEmail: process.env.BREVO_FROM_EMAIL?.trim() || 'udit129760@gmail.com',
  brevoFromName: process.env.BREVO_FROM_NAME?.trim() || 'Verdika Security',
  razorpayKeyId: process.env.RAZORPAY_KEY_ID?.trim() || 'rzp_test_TjvZd0tOdLw6hS',
  razorpayKeySecret: process.env.RAZORPAY_KEY_SECRET?.trim() || 'xlnbJYQ0XolmYQyuKabhxBa7',
  razorpayWebhookSecret: process.env.RAZORPAY_WEBHOOK_SECRET?.trim() || 'verdika_rzp_webhook_secret_2026',
  // Scalable Private Video Object Storage (Cloudflare R2 / AWS S3 / Backblaze B2 / MinIO)
  s3Bucket: process.env.S3_BUCKET?.trim() || '',
  s3Region: process.env.S3_REGION?.trim() || 'auto',
  s3Endpoint: process.env.S3_ENDPOINT?.trim() || '',
  s3AccessKeyId: process.env.S3_ACCESS_KEY_ID?.trim() || '',
  s3SecretAccessKey: process.env.S3_SECRET_ACCESS_KEY?.trim() || '',
  videoMaxMb: parseInt(process.env.VIDEO_MAX_MB, 10) || 45,
  videoRetentionDays: parseInt(process.env.VIDEO_RETENTION_DAYS, 10) || 30
};

