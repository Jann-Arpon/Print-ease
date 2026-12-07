import test from 'node:test';
import assert from 'node:assert/strict';
import { v2 as cloudinary } from 'cloudinary';
import { uploadOrderFile } from '../src/cloudinary-service.js';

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
          resource_type: options.resource_type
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
    assert.equal(uploadOptions.public_id, 'test/item-1.pdf');
  } finally {
    cloudinary.uploader.upload_stream = originalUploadStream;
  }
});
