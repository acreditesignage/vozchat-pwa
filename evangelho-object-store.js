import { createReadStream } from 'node:fs';

export async function createEvangelhoObjectStore(env) {
  const { EVANGELHO_S3_ENDPOINT: endpoint, EVANGELHO_S3_BUCKET: Bucket,
    EVANGELHO_S3_ACCESS_KEY: accessKeyId, EVANGELHO_S3_SECRET_KEY: secretAccessKey } = env;
  if (![endpoint, Bucket, accessKeyId, secretAccessKey].every(Boolean)) return null;
  const { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } = await import('@aws-sdk/client-s3');
  const client = new S3Client({ endpoint, region: env.EVANGELHO_S3_REGION || 'auto',
    credentials: { accessKeyId, secretAccessKey }, forcePathStyle: env.EVANGELHO_S3_PATH_STYLE === '1',
    requestChecksumCalculation: 'WHEN_REQUIRED', responseChecksumValidation: 'WHEN_REQUIRED' });
  const deadline = signal => signal ? AbortSignal.any([signal, AbortSignal.timeout(120000)]) : AbortSignal.timeout(120000);
  return {
    async put(Key, filename, { size, contentType, signal }) {
      const Body = createReadStream(filename);
      try {
        await client.send(new PutObjectCommand({ Bucket, Key, Body, ContentLength:size, ContentType:contentType }),
          { abortSignal:deadline(signal) });
      } finally {
        Body.destroy();
      }
    },
    async open(Key, { start, end, signal } = {}) {
      const Range = start === undefined ? undefined : `bytes=${start}-${end ?? ''}`;
      try {
        const result = await client.send(new GetObjectCommand({ Bucket, Key, Range }), { abortSignal:deadline(signal) });
        return result.Body;
      } catch (error) {
        if (error.name === 'NoSuchKey' || error.$metadata?.httpStatusCode === 404) error.code = 'ENOENT';
        throw error;
      }
    },
    async remove(Key) {
      await client.send(new DeleteObjectCommand({ Bucket, Key }), { abortSignal:deadline() });
    }
  };
}
