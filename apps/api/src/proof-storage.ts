import { randomUUID } from 'node:crypto';
import {
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Pool } from 'pg';
import type { readConfig } from './config.js';

type AppConfig = ReturnType<typeof readConfig>;

function createS3Client(config: AppConfig) {
  if (
    !config.S3_BUCKET ||
    !config.S3_REGION ||
    !config.S3_ACCESS_KEY_ID ||
    !config.S3_SECRET_ACCESS_KEY
  ) {
    throw new Error('Proof storage is not configured.');
  }
  return {
    bucket: config.S3_BUCKET,
    client: new S3Client({
      region: config.S3_REGION,
      endpoint: config.S3_ENDPOINT || undefined,
      forcePathStyle: Boolean(config.S3_ENDPOINT),
      credentials: {
        accessKeyId: config.S3_ACCESS_KEY_ID,
        secretAccessKey: config.S3_SECRET_ACCESS_KEY,
      },
    }),
  };
}

export async function createProofUpload(
  database: Pool,
  config: AppConfig,
  input: {
    deliveryId: string;
    riderId: string;
    contentType: string;
    fileName: string;
    checksum: string;
  },
) {
  const { bucket, client: storageClient } = createS3Client(config);
  const extension = input.contentType === 'application/pdf' ? 'pdf' : 'image';
  const objectKey = `proof/${input.deliveryId}/${randomUUID()}.${extension}`;
  const upload = await database.query<{ id: string }>(
    `INSERT INTO proof_uploads (
       delivery_id, rider_id, object_key, content_type, expected_checksum
     ) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [input.deliveryId, input.riderId, objectKey, input.contentType, input.checksum],
  );
  const uploadUrl = await getSignedUrl(
    storageClient,
    new PutObjectCommand({
      Bucket: bucket,
      Key: objectKey,
      ContentType: input.contentType,
      ChecksumSHA256: input.checksum,
      Metadata: { originalname: input.fileName.slice(0, 120) },
    }),
    { expiresIn: 300 },
  );
  return {
    uploadId: upload.rows[0]!.id,
    uploadUrl,
    objectKey,
    expiresInSeconds: 300,
    requiredHeaders: {
      'Content-Type': input.contentType,
      'x-amz-checksum-sha256': input.checksum,
    },
  };
}

export async function finalizeProofUpload(
  database: Pool,
  config: AppConfig,
  input: {
    deliveryId: string;
    riderId: string;
    uploadId: string;
    recipientName: string;
    recipientPinHash: string | null;
  },
) {
  const { bucket, client: storageClient } = createS3Client(config);
  const pending = await database.query<{
    objectKey: string;
    contentType: string;
    expectedChecksum: string;
  }>(
    `SELECT object_key AS "objectKey", content_type AS "contentType",
            expected_checksum AS "expectedChecksum"
     FROM proof_uploads
     WHERE id = $1 AND delivery_id = $2 AND rider_id = $3 AND completed_at IS NULL`,
    [input.uploadId, input.deliveryId, input.riderId],
  );
  const upload = pending.rows[0];
  if (!upload) throw new Error('Proof upload was not found or was already completed.');
  const head = await storageClient.send(
    new HeadObjectCommand({
      Bucket: bucket,
      Key: upload.objectKey,
      ChecksumMode: 'ENABLED',
    }),
  );
  if (
    !head.ContentLength ||
    head.ContentLength > 10 * 1024 * 1024 ||
    head.ContentType !== upload.contentType ||
    head.ChecksumSHA256 !== upload.expectedChecksum
  ) {
    throw new Error('Proof upload is incomplete, invalid, or exceeds the 10 MB limit.');
  }
  const databaseClient = await database.connect();
  try {
    await databaseClient.query('BEGIN');
    const assignment = await databaseClient.query(
      `SELECT 1 FROM deliveries d JOIN delivery_assignments a ON a.delivery_id = d.id
       WHERE d.id = $1 AND d.state = 'RIDER_ARRIVED_AT_DESTINATION'
         AND a.rider_id = $2 AND a.ended_at IS NULL
       FOR UPDATE OF d, a`,
      [input.deliveryId, input.riderId],
    );
    if (assignment.rowCount === 0) {
      await databaseClient.query('ROLLBACK');
      return { uploaded: false as const };
    }
    const completed = await databaseClient.query(
      `UPDATE proof_uploads SET completed_at = now() WHERE id = $1 AND completed_at IS NULL`,
      [input.uploadId],
    );
    if (completed.rowCount === 0) {
      await databaseClient.query('ROLLBACK');
      throw new Error('Proof upload was not found or was already completed.');
    }
    await databaseClient.query(
      `INSERT INTO proof_of_delivery (
         delivery_id, uploaded_by, object_key, content_type, checksum,
         recipient_name, recipient_pin_hash, confirmation_method
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        input.deliveryId,
        input.riderId,
        upload.objectKey,
        upload.contentType,
        upload.expectedChecksum,
        input.recipientName,
        input.recipientPinHash,
        input.recipientPinHash ? 'PIN_AND_PHOTO' : 'PHOTO',
      ],
    );
    await databaseClient.query('COMMIT');
  } catch (error) {
    await databaseClient.query('ROLLBACK');
    throw error;
  } finally {
    databaseClient.release();
  }
  return { uploaded: true, contentType: upload.contentType, confirmationMethod: input.recipientPinHash ? 'PIN_AND_PHOTO' : 'PHOTO' };
}
