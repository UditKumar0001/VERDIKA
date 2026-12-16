import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from '../config/env.js';
import { logger } from '../utils/logger.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const LOCAL_VIDEO_DIR = path.join(__dirname, '../private_uploads/student_ideas');

function hmacSha256(key, data, encoding) {
  return crypto.createHmac('sha256', key).update(data, 'utf8').digest(encoding);
}

function sha256Hex(data = '') {
  return crypto.createHash('sha256').update(data, 'utf8').digest('hex');
}

function encodeRfc3986Path(objectKey) {
  return String(objectKey)
    .split('/')
    .map((seg) => encodeURIComponent(seg).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()))
    .join('/');
}

/**
 * Checks whether S3-compatible private object storage (Cloudflare R2 / AWS S3 / Backblaze B2) is configured.
 */
export function isObjectStorageConfigured() {
  return Boolean(config.s3Bucket && config.s3AccessKeyId && config.s3SecretAccessKey);
}

export function isS3StorageRef(storageRef) {
  return typeof storageRef === 'string' && storageRef.startsWith('s3://');
}

export function extractS3KeyFromRef(storageRef) {
  if (!isS3StorageRef(storageRef)) return null;
  return storageRef.slice('s3://'.length);
}

/**
 * Builds an AWS Signature Version 4 Presigned URL compatible with AWS S3, Cloudflare R2, and Backblaze B2.
 */
export function generatePresignedObjectUrl({ method = 'GET', objectKey, expiresSeconds = 120, contentType = null }) {
  if (!isObjectStorageConfigured()) {
    throw new Error('Object storage credentials are not configured.');
  }

  const bucket = config.s3Bucket;
  const region = config.s3Region || 'auto';
  const baseEndpoint = config.s3Endpoint
    ? config.s3Endpoint.replace(/\/+$/, '')
    : `https://s3.${region}.amazonaws.com`;

  const parsedBase = new URL(baseEndpoint);
  const host = parsedBase.host;
  const encodedKey = encodeRfc3986Path(objectKey);
  const canonicalUri = `${parsedBase.pathname.replace(/\/+$/, '')}/${bucket}/${encodedKey}`.replace(/\/+/g, '/');

  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const credential = `${config.s3AccessKeyId}/${credentialScope}`;

  const queryParams = {
    'X-Amz-Algorithm': 'AWS4-HMAC-SHA256',
    'X-Amz-Credential': credential,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expiresSeconds),
    'X-Amz-SignedHeaders': contentType && method === 'PUT' ? 'content-type;host' : 'host'
  };

  const canonicalQuery = Object.keys(queryParams)
    .sort()
    .map((k) => `${encodeURIComponent(k)}=${encodeURIComponent(queryParams[k])}`)
    .join('&');

  const canonicalHeaders =
    contentType && method === 'PUT'
      ? `content-type:${contentType}\nhost:${host}\n`
      : `host:${host}\n`;
  const signedHeaders = queryParams['X-Amz-SignedHeaders'];

  const canonicalRequest = [
    method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    'UNSIGNED-PAYLOAD'
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest)
  ].join('\n');

  const kDate = hmacSha256(`AWS4${config.s3SecretAccessKey}`, dateStamp);
  const kRegion = hmacSha256(kDate, region);
  const kService = hmacSha256(kRegion, 's3');
  const kSigning = hmacSha256(kService, 'aws4_request');
  const signature = hmacSha256(kSigning, stringToSign, 'hex');

  return `${parsedBase.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/**
 * Uploads a temporary local file to S3/R2 and immediately unlinks the local copy so server disk stays near zero.
 */
export async function persistUploadedVideo({ localFilePath, studentUserId, originalName, mimeType, size }) {
  if (!localFilePath || !fs.existsSync(localFilePath)) return null;

  if (!isObjectStorageConfigured()) {
    return {
      storageRef: localFilePath,
      driver: 'local_disk',
      size: Number(size || fs.statSync(localFilePath).size)
    };
  }

  const ext = path.extname(originalName || localFilePath).toLowerCase() || '.mp4';
  const objectKey = `private-ideas/${studentUserId}/${Date.now()}-${crypto.randomUUID().slice(0, 8)}${ext}`;
  const putUrl = generatePresignedObjectUrl({
    method: 'PUT',
    objectKey,
    expiresSeconds: 300,
    contentType: mimeType || 'video/mp4'
  });

  const buffer = fs.readFileSync(localFilePath);
  const res = await fetch(putUrl, {
    method: 'PUT',
    headers: { 'Content-Type': mimeType || 'video/mp4' },
    body: buffer
  });

  if (!res.ok) {
    throw new Error(`Object storage upload failed (${res.status} ${res.statusText})`);
  }

  // Delete Render/local temp copy immediately once safely stored in S3/R2
  fs.unlink(localFilePath, () => {});
  return {
    storageRef: `s3://${objectKey}`,
    driver: 's3_object_storage',
    size: buffer.length
  };
}

/**
 * Checks metadata (HEAD) of a direct browser-uploaded S3/R2 object.
 */
export async function verifyDirectUploadedObject(objectKey) {
  if (!isObjectStorageConfigured()) return { exists: false, size: 0 };
  try {
    const headUrl = generatePresignedObjectUrl({ method: 'HEAD', objectKey, expiresSeconds: 60 });
    const res = await fetch(headUrl, { method: 'HEAD', signal: AbortSignal.timeout(4000) });
    if (!res.ok) return { exists: false, size: 0 };
    return {
      exists: true,
      size: Number(res.headers.get('content-length') || 0),
      mimeType: res.headers.get('content-type') || 'video/mp4'
    };
  } catch {
    return { exists: false, size: 0 };
  }
}

/**
 * Provides a readable local file path for Gemini analysis, streaming from S3/R2 to /tmp only temporarily and cleaning up.
 */
export async function withReadableLocalVideo(storageRef, fn) {
  if (!storageRef) return fn(null, 0);

  if (!isS3StorageRef(storageRef)) {
    const exists = fs.existsSync(storageRef);
    const size = exists ? fs.statSync(storageRef).size : 0;
    return fn(exists ? storageRef : null, size);
  }

  const objectKey = extractS3KeyFromRef(storageRef);
  const tmpPath = path.join(os.tmpdir(), `verdika-eval-${crypto.randomUUID()}${path.extname(objectKey) || '.mp4'}`);
  try {
    const getUrl = generatePresignedObjectUrl({ method: 'GET', objectKey, expiresSeconds: 180 });
    const res = await fetch(getUrl, { signal: AbortSignal.timeout(15000) });
    if (!res.ok) {
      throw new Error(`Failed to fetch S3 video for AI audit (${res.status})`);
    }
    const arrayBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    fs.writeFileSync(tmpPath, buf);
    return await fn(tmpPath, buf.length);
  } finally {
    fs.unlink(tmpPath, () => {});
  }
}

/**
 * Deletes stored binary (S3/R2 or local disk) when AI rejects or retention expires while preserving JSON transcripts.
 */
export async function deleteStoredVideo(storageRef) {
  if (!storageRef) return;
  try {
    if (isS3StorageRef(storageRef) && isObjectStorageConfigured()) {
      const objectKey = extractS3KeyFromRef(storageRef);
      const delUrl = generatePresignedObjectUrl({ method: 'DELETE', objectKey, expiresSeconds: 60 });
      await fetch(delUrl, { method: 'DELETE' });
    } else if (!isS3StorageRef(storageRef) && fs.existsSync(storageRef)) {
      fs.unlinkSync(storageRef);
    }
  } catch (err) {
    logger.warn(`[VideoStorageService] Cleanup skipped for ${storageRef}: ${err.message}`);
  }
}

/**
 * Cleans up expired local temp/rejected videos exceeding retention policy or local dev disk cap (1.5 GB).
 */
export function cleanupExpiredLocalVideos() {
  try {
    if (!fs.existsSync(LOCAL_VIDEO_DIR)) return { removedCount: 0, totalMb: 0 };
    const maxAgeMs = (config.videoRetentionDays || 30) * 24 * 60 * 60 * 1000;
    const now = Date.now();
    const entries = fs.readdirSync(LOCAL_VIDEO_DIR).map((name) => {
      const fullPath = path.join(LOCAL_VIDEO_DIR, name);
      const stat = fs.statSync(fullPath);
      return { name, fullPath, size: stat.size, mtimeMs: stat.mtimeMs };
    });

    let removedCount = 0;
    let totalBytes = entries.reduce((acc, e) => acc + e.size, 0);

    // 1. Remove expired files older than retention window
    for (const item of entries) {
      if (now - item.mtimeMs > maxAgeMs) {
        fs.unlinkSync(item.fullPath);
        totalBytes -= item.size;
        removedCount += 1;
      }
    }

    // 2. Enforce emergency disk cap (1.5 GB) in FIFO order on local fallback storage
    const MAX_LOCAL_BYTES = 1.5 * 1024 * 1024 * 1024;
    if (totalBytes > MAX_LOCAL_BYTES) {
      const remaining = entries
        .filter((e) => fs.existsSync(e.fullPath))
        .sort((a, b) => a.mtimeMs - b.mtimeMs);
      for (const item of remaining) {
        if (totalBytes <= MAX_LOCAL_BYTES) break;
        fs.unlinkSync(item.fullPath);
        totalBytes -= item.size;
        removedCount += 1;
      }
    }

    return { removedCount, totalMb: Number((totalBytes / (1024 * 1024)).toFixed(2)) };
  } catch {
    return { removedCount: 0, totalMb: 0 };
  }
}

export function getVideoStorageStatus() {
  const localStats = cleanupExpiredLocalVideos();
  return {
    driver: isObjectStorageConfigured() ? 's3_object_storage' : 'local_disk_fallback',
    directPresignedUploadsEnabled: isObjectStorageConfigured(),
    maxVideoMb: config.videoMaxMb || 45,
    retentionDays: config.videoRetentionDays || 30,
    localFallbackUsedMb: localStats.totalMb
  };
}
