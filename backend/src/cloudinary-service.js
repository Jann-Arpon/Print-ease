import { v2 as cloudinary } from 'cloudinary';

export const isCloudinaryConfigured = () => Boolean(
  process.env.CLOUDINARY_CLOUD_NAME
  && process.env.CLOUDINARY_API_KEY
  && process.env.CLOUDINARY_API_SECRET
);

if (isCloudinaryConfigured()) {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true
  });
}

export const uploadOrderFile = (file, uploadReference, index) => new Promise((resolve, reject) => {
  const resourceType = file.mimetype === 'application/pdf' ? 'raw' : 'image';
  const fileExtension = resourceType === 'raw' ? '.pdf' : '';
  const stream = cloudinary.uploader.upload_stream({
    folder: 'printease/orders',
    public_id: `${uploadReference}/item-${index + 1}${fileExtension}`,
    resource_type: resourceType,
    type: resourceType === 'raw' ? 'authenticated' : 'upload',
    overwrite: false
  }, (error, result) => {
    if (error) {
      console.error('Cloudinary rejected an order-file upload.', {
        httpCode: error.http_code,
        message: error.message
      });
      reject(new Error('Cloudinary could not store one of the design files.'));
      return;
    }
    if (!result?.secure_url || !result.public_id) {
      reject(new Error('Cloudinary returned incomplete file information.'));
      return;
    }
    resolve({
      publicId: result.public_id,
      secureUrl: result.secure_url,
      resourceType: result.resource_type,
      deliveryType: result.type
    });
  });
  stream.end(file.buffer);
});

export const createAdminOrderFileDownloadUrl = file => {
  const deliveryType = file.CloudinaryDeliveryType || 'upload';
  if (typeof file.CloudinaryPublicId !== 'string'
    || !file.CloudinaryPublicId
    || !['upload', 'private', 'authenticated'].includes(deliveryType)) {
    throw new Error('The Cloudinary order-file reference is invalid.');
  }
  return cloudinary.utils.private_download_url(
    file.CloudinaryPublicId,
    'pdf',
    {
      resource_type: 'raw',
      type: deliveryType,
      expires_at: Math.floor(Date.now() / 1000) + 300,
      attachment: true
    }
  );
};

export const cleanupCloudinaryUploads = async assets => {
  const results = await Promise.allSettled(assets.map(async asset => {
    if (!isCloudinaryConfigured()) {
      throw new Error('Cloudinary credentials are not configured.');
    }
    const result = await cloudinary.uploader.destroy(
      asset.publicId,
      {
        resource_type: asset.resourceType,
        type: asset.deliveryType || 'upload'
      }
    );
    if (!['ok', 'not found'].includes(result?.result)) {
      throw new Error(`Cloudinary returned ${result?.result || 'an unknown result'}.`);
    }
  }));
  let failed = 0;
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      failed += 1;
      console.error(`Could not clean up Cloudinary upload ${assets[index].publicId}.`, result.reason?.message);
    }
  });
  return { deleted: assets.length - failed, failed };
};
