import test from 'node:test';
import assert from 'node:assert/strict';
import { v2 as cloudinary } from 'cloudinary';
import {
  cleanupCloudinaryUploads,
  createAdminOrderFileDownloadUrl,
  uploadOrderFile
} from '../src/cloudinary-service.js';

test('PDF uploads include a PDF extension in the Cloudinary public ID', async () => {
  const originalUploadStream = cloudinary.uploader.upload_stream;
  let uploadOptions;
  cloudinary.uploader.upload_stream = (options, callback) => {
    uploadOptions = options;
    return {
      end() {
        callback(null, {
          secure_url: 'https://res.cloudinary.com/example/raw/upload/orders/test/item-1.pdf',
          public_id: options.public_id,
          resource_type: options.resource_type,
          type: options.type
        });
      }
    };
  };

  try {
    await uploadOrderFile({
      mimetype: 'application/pdf',
      buffer: Buffer.from('%PDF-1.7')
    }, 'test', 0);

    assert.equal(uploadOptions.resource_type, 'raw');
    assert.equal(uploadOptions.type, 'authenticated');
    assert.equal(uploadOptions.public_id, 'test/item-1.pdf');
  } finally {
    cloudinary.uploader.upload_stream = originalUploadStream;
  }
});

test('image uploads use Cloudinary image storage', async () => {
  const originalUploadStream = cloudinary.uploader.upload_stream;
  let uploadOptions;
  cloudinary.uploader.upload_stream = (options, callback) => {
    uploadOptions = options;
    return {
      end() {
        callback(null, {
          secure_url: 'https://res.cloudinary.com/example/image/upload/orders/test/item-1',
          public_id: options.public_id,
          resource_type: options.resource_type,
          type: options.type
        });
      }
    };
  };

  try {
    await uploadOrderFile({
      mimetype: 'image/png',
      buffer: Buffer.from([137, 80, 78, 71])
    }, 'test', 0);

    assert.equal(uploadOptions.resource_type, 'image');
    assert.equal(uploadOptions.type, 'upload');
    assert.equal(uploadOptions.folder, 'printease/orders');
    assert.equal(uploadOptions.public_id, 'test/item-1');
  } finally {
    cloudinary.uploader.upload_stream = originalUploadStream;
  }
});

test('admin PDF downloads use expiring signed Cloudinary links', () => {
  const originalPrivateDownloadUrl = cloudinary.utils.private_download_url;
  let downloadArguments;
  cloudinary.utils.private_download_url = (...args) => {
    downloadArguments = args;
    return 'https://download.example/signed.pdf';
  };
  const now = Math.floor(Date.now() / 1000);

  try {
    const url = createAdminOrderFileDownloadUrl({
      CloudinaryPublicId: 'orders/test/item-1.pdf',
      CloudinaryDeliveryType: 'authenticated'
    });

    assert.equal(url, 'https://download.example/signed.pdf');
    assert.equal(downloadArguments[0], 'orders/test/item-1.pdf');
    assert.equal(downloadArguments[1], 'pdf');
    assert.equal(downloadArguments[2].resource_type, 'raw');
    assert.equal(downloadArguments[2].type, 'authenticated');
    assert.equal(downloadArguments[2].attachment, true);
    assert.ok(downloadArguments[2].expires_at >= now + 299);
    assert.ok(downloadArguments[2].expires_at <= now + 300);
  } finally {
    cloudinary.utils.private_download_url = originalPrivateDownloadUrl;
  }
});

test('authenticated order files are deleted using their Cloudinary delivery type', async () => {
  const originalDestroy = cloudinary.uploader.destroy;
  const originalCloudName = process.env.CLOUDINARY_CLOUD_NAME;
  const originalApiKey = process.env.CLOUDINARY_API_KEY;
  const originalApiSecret = process.env.CLOUDINARY_API_SECRET;
  let destroyOptions;
  cloudinary.uploader.destroy = async (_publicId, options) => {
    destroyOptions = options;
    return { result: 'ok' };
  };
  process.env.CLOUDINARY_CLOUD_NAME = 'test';
  process.env.CLOUDINARY_API_KEY = 'test';
  process.env.CLOUDINARY_API_SECRET = 'test';

  try {
    const result = await cleanupCloudinaryUploads([{
      publicId: 'orders/test/item-1.pdf',
      resourceType: 'raw',
      deliveryType: 'authenticated'
    }]);

    assert.deepEqual(result, { deleted: 1, failed: 0 });
    assert.deepEqual(destroyOptions, {
      resource_type: 'raw',
      type: 'authenticated'
    });
  } finally {
    cloudinary.uploader.destroy = originalDestroy;
    if (originalCloudName === undefined) {
      delete process.env.CLOUDINARY_CLOUD_NAME;
    } else {
      process.env.CLOUDINARY_CLOUD_NAME = originalCloudName;
    }
    if (originalApiKey === undefined) {
      delete process.env.CLOUDINARY_API_KEY;
    } else {
      process.env.CLOUDINARY_API_KEY = originalApiKey;
    }
    if (originalApiSecret === undefined) {
      delete process.env.CLOUDINARY_API_SECRET;
    } else {
      process.env.CLOUDINARY_API_SECRET = originalApiSecret;
    }
  }
});
