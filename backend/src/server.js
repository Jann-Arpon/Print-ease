import 'dotenv/config';
import { randomBytes, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import express from 'express';
import session from 'express-session';
import MongoStore from 'connect-mongo';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { MongoClient, ObjectId } from 'mongodb';
import { verifyAdminPassword } from './admin-auth.js';
import {
  acceptPendingOrder,
  advanceProductionOrder,
  cancelOrderWithTrackingToken,
  createPendingOrder,
  deleteOrder,
  getOrderTrackingSummaries,
  getOrderTrackingStatus,
  listAdminOrders,
  OrderError,
  prepareOrderDraft,
  rejectPendingOrder
} from './order-service.js';
import {
  cleanupCloudinaryUploads,
  createAdminOrderFileDownloadUrl,
  isCloudinaryConfigured,
  uploadOrderFile
} from './cloudinary-service.js';
import {
  createInventoryItem,
  deleteInventoryItem,
  InventoryError,
  listInventoryItems,
  updateInventoryItem
} from './inventory-service.js';

const requiredEnvironmentVariable = name => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
};

const verifyFileSignature = file => {
  if (file.mimetype === 'application/pdf') {
    return file.buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  }
  if (file.mimetype === 'image/png') {
    return file.buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  }
  if (file.mimetype === 'image/jpeg') {
    return file.buffer[0] === 0xff && file.buffer[1] === 0xd8 && file.buffer[2] === 0xff;
  }
  return false;
};

const start = async () => {
  const mongoUri = requiredEnvironmentVariable('MONGODB_URI');
  const databaseName = requiredEnvironmentVariable('MONGODB_DATABASE');
  const port = Number(process.env.PORT || 3000);
  const sessionSecret = process.env.SESSION_SECRET || randomBytes(32).toString('hex');

  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be a whole number between 1 and 65535.');
  }
  if (!process.env.SESSION_SECRET && process.env.NODE_ENV === 'production') {
    throw new Error('SESSION_SECRET must be set in production.');
  }

  const mongoClient = new MongoClient(mongoUri);
  await mongoClient.connect();
  const database = mongoClient.db(databaseName);
  await database.command({ ping: 1 });
  const lastQueueEntry = await database.collection('Queue')
    .find({}, { projection: { QueuePosition: 1 } })
    .sort({ QueuePosition: -1 })
    .limit(1)
    .next();
  await database.collection('QueueSequence').updateOne(
    { _id: 'main' },
    { $setOnInsert: { value: lastQueueEntry?.QueuePosition || 0 } },
    { upsert: true }
  );
  const existingNumberedOrders = await database.collection('Orders')
    .find({ OrderNumber: /^PE-\d+$/ }, { projection: { OrderNumber: 1 } })
    .toArray();
  const highestOrderNumber = existingNumberedOrders.reduce((highest, order) => {
    const sequence = Number(order.OrderNumber.slice(3));
    if (!Number.isSafeInteger(sequence)) {
      throw new Error('An existing sequential order number exceeds the safe range.');
    }
    return Math.max(highest, sequence);
  }, 0);
  await database.collection('OrderSequence').updateOne(
    { _id: 'main' },
    { $max: { value: highestOrderNumber } },
    { upsert: true }
  );
  await database.collection('Orders').createIndex(
    { TrackingTokenHash: 1 },
    { unique: true, sparse: true, name: 'tracking_token_hash_unique' }
  );

  const sessionStore = MongoStore.create({
    client: mongoClient,
    dbName: databaseName,
    collectionName: 'AdminSessions',
    ttl: 8 * 60 * 60
  });
  const app = express();
  const fileUpload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: 20 * 1024 * 1024,
      files: 10,
      fields: 1,
      fieldSize: 100 * 1024
    }
  });
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false
  });
  const orderLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    standardHeaders: true,
    legacyHeaders: false
  });
  const trackingLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false
  });

  if (process.env.NODE_ENV === 'production') {
    app.set('trust proxy', 1);
  }

  app.disable('x-powered-by');
  app.use(session({
    name: 'printease.sid',
    secret: sessionSecret,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'strict',
      secure: process.env.NODE_ENV === 'production',
      maxAge: 8 * 60 * 60 * 1000
    }
  }));
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_request, response) => {
    response.json({ status: 'ok', database: 'connected' });
  });

  app.get('/api/checkout/status', async (_request, response) => {
    const uploadsAvailable = isCloudinaryConfigured();
    const adminAvailable = Boolean(await database.collection('AdminUsers').findOne(
      { IsActive: { $ne: false } },
      { projection: { _id: 1 } }
    ));
    const available = uploadsAvailable && adminAvailable;
    response.json({
      available,
      message: available ? '' : !uploadsAvailable
        ? 'Checkout will be available after Cloudinary uploads are configured.'
        : 'Create an admin account with npm run admin:create before accepting orders.'
    });
  });

  app.post('/api/admin/login', loginLimiter, async (request, response) => {
    const { username, password } = request.body || {};

    if (typeof username !== 'string' || typeof password !== 'string'
      || username.length > 200 || password.length > 200) {
      response.status(401).json({ error: 'Incorrect username or password.' });
      return;
    }

    const admin = await database.collection('AdminUsers').findOne({
      Username: username,
      IsActive: { $ne: false }
    });
    if (!admin || !await verifyAdminPassword(password, admin.PasswordHash)) {
      response.status(401).json({ error: 'Incorrect username or password.' });
      return;
    }

    await new Promise((resolve, reject) => {
      request.session.regenerate(error => error ? reject(error) : resolve());
    });
    request.session.isAdmin = true;
    request.session.adminUsername = admin.Username;
    await new Promise((resolve, reject) => {
      request.session.save(error => error ? reject(error) : resolve());
    });
    response.json({ authenticated: true });
  });

  app.get('/api/admin/session', (request, response) => {
    response.json({ authenticated: request.session.isAdmin === true });
  });

  const requireAdmin = (request, response, next) => {
    if (request.session.isAdmin !== true) {
      response.status(401).json({ error: 'Please log in to continue.' });
      return;
    }
    next();
  };

  app.post('/api/admin/logout', requireAdmin, async (request, response) => {
    await new Promise((resolve, reject) => {
      request.session.destroy(error => error ? reject(error) : resolve());
    });
    response.clearCookie('printease.sid', {
      httpOnly: true,
      sameSite: 'strict',
      secure: process.env.NODE_ENV === 'production'
    });
    response.json({ authenticated: false });
  });

  app.get('/api/admin/inventory', requireAdmin, async (_request, response) => {
    response.json({ items: await listInventoryItems(database) });
  });

  app.post('/api/admin/inventory', requireAdmin, async (request, response) => {
    const item = await createInventoryItem(database, request.body);
    response.status(201).json({ item });
  });

  app.put('/api/admin/inventory/:itemId', requireAdmin, async (request, response) => {
    if (!ObjectId.isValid(request.params.itemId)) {
      response.status(400).json({ error: 'Invalid inventory item ID.' });
      return;
    }
    const item = await updateInventoryItem(
      database,
      new ObjectId(request.params.itemId),
      request.body
    );
    response.json({ item });
  });

  app.delete('/api/admin/inventory/:itemId', requireAdmin, async (request, response) => {
    if (!ObjectId.isValid(request.params.itemId)) {
      response.status(400).json({ error: 'Invalid inventory item ID.' });
      return;
    }
    response.json(await deleteInventoryItem(database, new ObjectId(request.params.itemId)));
  });

  app.get('/api/admin/orders', requireAdmin, async (request, response) => {
    const status = request.query.status;
    if (!['Pending', 'Queued', 'Completed', 'Rejected', 'Cancelled'].includes(status)) {
      response.status(400).json({ error: 'Choose Pending, Queued, Completed, Rejected, or Cancelled orders.' });
      return;
    }
    response.json({ orders: await listAdminOrders(database, status) });
  });

  app.get('/api/admin/orders/:orderId/files/:itemId', requireAdmin, async (request, response) => {
    if (!ObjectId.isValid(request.params.orderId) || !ObjectId.isValid(request.params.itemId)) {
      response.status(400).json({ error: 'Invalid order or item ID.' });
      return;
    }
    const orderId = new ObjectId(request.params.orderId);
    const orderItemId = new ObjectId(request.params.itemId);
    const orderItem = await database.collection('OrderItem').findOne(
      { _id: orderItemId, OrderID: orderId },
      { projection: { _id: 1 } }
    );
    if (!orderItem) {
      response.status(404).json({ error: 'Order design file not found.' });
      return;
    }
    const file = await database.collection('OrderFile').findOne(
      { OrderItemID: orderItemId },
      { projection: { FileType: 1, CloudinaryPublicId: 1, CloudinaryDeliveryType: 1 } }
    );
    if (!file || file.FileType !== 'application/pdf' || !file.CloudinaryPublicId) {
      response.status(404).json({ error: 'Order PDF not found.' });
      return;
    }
    if (!isCloudinaryConfigured()) {
      response.status(503).json({ error: 'PDF downloads are temporarily unavailable.' });
      return;
    }
    if (request.query.preview === '1') {
      let cloudinaryResponse;
      try {
        cloudinaryResponse = await fetch(createAdminOrderFileDownloadUrl(file));
      } catch (error) {
        console.error('Could not retrieve an order PDF for preview.', error);
        response.status(502).json({ error: 'PDF preview is temporarily unavailable.' });
        return;
      }
      if (!cloudinaryResponse.ok || !cloudinaryResponse.body) {
        console.error('Cloudinary could not provide an order PDF preview.', {
          status: cloudinaryResponse.status
        });
        response.status(502).json({ error: 'PDF preview is temporarily unavailable.' });
        return;
      }
      response.set({
        'cache-control': 'private, no-store',
        'content-disposition': 'inline',
        'content-type': 'application/pdf',
        'x-content-type-options': 'nosniff'
      });
      if (cloudinaryResponse.headers.has('content-length')) {
        response.set('content-length', cloudinaryResponse.headers.get('content-length'));
      }
      await pipeline(Readable.fromWeb(cloudinaryResponse.body), response);
      return;
    }
    response.redirect(302, createAdminOrderFileDownloadUrl(file));
  });

  app.post('/api/admin/orders/:orderId/accept', requireAdmin, async (request, response) => {
    if (!ObjectId.isValid(request.params.orderId)) {
      response.status(400).json({ error: 'Invalid order ID.' });
      return;
    }
    const approvingAdmin = await database.collection('AdminUsers').findOne({
      Username: request.session.adminUsername,
      IsActive: { $ne: false }
    }, { projection: { _id: 1 } });
    if (!approvingAdmin) {
      response.status(401).json({ error: 'Please log in to continue.' });
      return;
    }
    const result = await acceptPendingOrder({
      client: mongoClient,
      database,
      orderId: new ObjectId(request.params.orderId),
      adminId: approvingAdmin._id,
      adminUsername: request.session.adminUsername
    });
    response.json(result);
  });

  app.post('/api/admin/orders/:orderId/status', requireAdmin, async (request, response) => {
    if (!ObjectId.isValid(request.params.orderId)) {
      response.status(400).json({ error: 'Invalid order ID.' });
      return;
    }
    const result = await advanceProductionOrder({
      client: mongoClient,
      database,
      orderId: new ObjectId(request.params.orderId),
      nextStatus: request.body?.status,
      adminUsername: request.session.adminUsername
    });
    response.json(result);
  });

  app.post('/api/admin/orders/:orderId/reject', requireAdmin, async (request, response) => {
    if (!ObjectId.isValid(request.params.orderId)) {
      response.status(400).json({ error: 'Invalid order ID.' });
      return;
    }
    const result = await rejectPendingOrder({
      client: mongoClient,
      database,
      orderId: new ObjectId(request.params.orderId),
      adminUsername: request.session.adminUsername
    });
    response.json(result);
  });

  app.delete('/api/admin/orders/:orderId', requireAdmin, async (request, response) => {
    if (!ObjectId.isValid(request.params.orderId)) {
      response.status(400).json({ error: 'Invalid order ID.' });
      return;
    }
    const result = await deleteOrder({
      client: mongoClient,
      database,
      orderId: new ObjectId(request.params.orderId)
    });
    const cleanup = await cleanupCloudinaryUploads(result.assets);
    response.json({
      deleted: true,
      cloudinaryCleanupFailed: cleanup.failed
    });
  });

  app.post('/api/order-tracking', trackingLimiter, async (request, response) => {
    response.set('Cache-Control', 'no-store');
    const order = await getOrderTrackingStatus(database, request.body?.token);
    if (!order) {
      response.status(404).json({ error: 'This tracking link is invalid or unavailable.' });
      return;
    }
    response.json({ order });
  });

  app.post('/api/order-tracking/cancel', trackingLimiter, async (request, response) => {
    response.set('Cache-Control', 'no-store');
    const result = await cancelOrderWithTrackingToken({
      client: mongoClient,
      database,
      token: request.body?.token
    });
    if (!result) {
      response.status(404).json({ error: 'This tracking link is invalid or unavailable.' });
      return;
    }
    response.json(result);
  });

  app.post('/api/order-tracking/check', trackingLimiter, async (request, response) => {
    response.set('Cache-Control', 'no-store');
    const orderSummaries = await getOrderTrackingSummaries(database, request.body?.tokens);
    response.json({
      availableTokens: orderSummaries.map(order => order.trackingToken),
      orderSummaries
    });
  });

  app.post('/api/orders', orderLimiter, (request, response, next) => {
    if (!isCloudinaryConfigured()) {
      response.status(503).json({
        error: 'Order submission is unavailable until Cloudinary is configured.'
      });
      return;
    }
    next();
  }, fileUpload.array('files', 10), async (request, response) => {
    let uploadedAssets = [];
    try {
      const checkoutValue = request.body.checkout;
      if (typeof checkoutValue !== 'string') {
        throw new OrderError('Checkout details are missing.', 400);
      }

      let checkout;
      try {
        checkout = JSON.parse(checkoutValue);
      } catch {
        throw new OrderError('Checkout details are invalid.', 400);
      }

      const files = request.files || [];
      if (files.reduce((total, file) => total + file.size, 0) > 50 * 1024 * 1024) {
        throw new OrderError('The combined design files must be 50 MB or smaller.', 400);
      }
      if (files.some(file => !verifyFileSignature(file))) {
        throw new OrderError('A design file is invalid or does not match its file type.', 400);
      }

      const draft = await prepareOrderDraft(database, checkout, files);
      const uploadReference = randomUUID();
      for (let index = 0; index < files.length; index += 1) {
        uploadedAssets.push(await uploadOrderFile(files[index], uploadReference, index));
      }
      const order = await createPendingOrder({
        client: mongoClient,
        database,
        draft,
        uploadedAssets
      });
      response.status(201).json(order);
    } catch (error) {
      if (uploadedAssets.length) {
        await cleanupCloudinaryUploads(uploadedAssets);
      }
      throw error;
    }
  });

  app.use('/api', (_request, response) => {
    response.status(404).json({ error: 'API route not found.' });
  });

  const websiteRoot = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../print-studio-updated-v3/print-website-v2'
  );
  app.use(express.static(websiteRoot));

  app.use((error, _request, response, next) => {
    if (response.headersSent) {
      console.error('Request failed after the response was sent:', error.message);
      next(error);
      return;
    }
    if (error instanceof multer.MulterError) {
      const message = error.code === 'LIMIT_FILE_SIZE'
        ? 'Each design file must be 20 MB or smaller.'
        : 'The uploaded files could not be accepted.';
      response.status(400).json({ error: message });
      return;
    }
    if (error.message === 'Unexpected end of form') {
      console.warn('Order upload ended before the multipart form was complete.');
      response.status(400).json({
        error: 'The upload was interrupted before it finished. Please try again on a stable connection.'
      });
      return;
    }
    if (error instanceof SyntaxError && error.status === 400 && Object.hasOwn(error, 'body')) {
      response.status(400).json({ error: 'Request body must be valid JSON.' });
      return;
    }
    if (error instanceof OrderError) {
      response.status(error.statusCode).json({ error: error.message });
      return;
    }
    if (error instanceof InventoryError) {
      response.status(error.statusCode).json({ error: error.message });
      return;
    }
    console.error('API request failed:', error.message);
    response.status(500).json({ error: 'The request could not be completed.' });
  });

  const server = app.listen(port, () => {
    console.log(`Print-ease website and API listening on http://localhost:${port}`);
  });

  const close = async () => {
    await new Promise(resolve => server.close(resolve));
    await sessionStore.close();
    await mongoClient.close();
  };

  const handleShutdown = () => {
    close().catch(error => {
      console.error('Could not shut down the Print-ease API cleanly:', error.message);
      process.exitCode = 1;
    });
  };
  process.once('SIGINT', handleShutdown);
  process.once('SIGTERM', handleShutdown);
};

start().catch(error => {
  console.error('Could not start the Print-ease API:', error.message);
  process.exitCode = 1;
});
