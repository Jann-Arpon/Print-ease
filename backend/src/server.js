import 'dotenv/config';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import express from 'express';
import session from 'express-session';
import MongoStore from 'connect-mongo';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import { MongoClient, ObjectId } from 'mongodb';
import {
  acceptPendingOrder,
  createPendingOrder,
  deleteOrder,
  listAdminOrders,
  OrderError,
  prepareOrderDraft,
  rejectPendingOrder
} from './order-service.js';
import {
  cleanupCloudinaryUploads,
  isCloudinaryConfigured,
  uploadOrderFile
} from './cloudinary-service.js';

const requiredEnvironmentVariable = name => {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
};

const safeEqual = (candidate, expected) => {
  const candidateBuffer = Buffer.from(candidate);
  const expectedBuffer = Buffer.from(expected);
  return candidateBuffer.length === expectedBuffer.length
    && timingSafeEqual(candidateBuffer, expectedBuffer);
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

  app.get('/api/checkout/status', (_request, response) => {
    const uploadsAvailable = isCloudinaryConfigured();
    const adminAvailable = Boolean(process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD);
    const available = uploadsAvailable && adminAvailable;
    response.json({
      available,
      message: available ? '' : !uploadsAvailable
        ? 'Checkout will be available after Cloudinary uploads are configured.'
        : 'Set ADMIN_USERNAME and ADMIN_PASSWORD in backend/.env before accepting orders.'
    });
  });

  app.post('/api/admin/login', loginLimiter, async (request, response) => {
    const expectedUsername = process.env.ADMIN_USERNAME;
    const expectedPassword = process.env.ADMIN_PASSWORD;
    const { username, password } = request.body || {};

    if (!expectedUsername || !expectedPassword) {
      response.status(503).json({ error: 'Admin login is not configured on the server.' });
      return;
    }
    if (typeof username !== 'string' || typeof password !== 'string'
      || username.length > 200 || password.length > 200
      || !safeEqual(username, expectedUsername) || !safeEqual(password, expectedPassword)) {
      response.status(401).json({ error: 'Incorrect username or password.' });
      return;
    }

    await new Promise((resolve, reject) => {
      request.session.regenerate(error => error ? reject(error) : resolve());
    });
    request.session.isAdmin = true;
    request.session.adminUsername = expectedUsername;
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

  app.get('/api/admin/orders', requireAdmin, async (request, response) => {
    const status = request.query.status;
    if (!['Pending', 'Queued', 'Rejected'].includes(status)) {
      response.status(400).json({ error: 'Choose Pending, Queued, or Rejected orders.' });
      return;
    }
    response.json({ orders: await listAdminOrders(database, status) });
  });

  app.post('/api/admin/orders/:orderId/accept', requireAdmin, async (request, response) => {
    if (!ObjectId.isValid(request.params.orderId)) {
      response.status(400).json({ error: 'Invalid order ID.' });
      return;
    }
    const result = await acceptPendingOrder({
      client: mongoClient,
      database,
      orderId: new ObjectId(request.params.orderId),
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
      const orderNumber = `PE-${Date.now().toString(36).toUpperCase()}-${randomBytes(4).toString('hex').toUpperCase()}`;
      for (let index = 0; index < files.length; index += 1) {
        uploadedAssets.push(await uploadOrderFile(files[index], orderNumber, index));
      }
      const order = await createPendingOrder({
        client: mongoClient,
        database,
        draft,
        orderNumber,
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
    if (error instanceof SyntaxError && error.status === 400 && Object.hasOwn(error, 'body')) {
      response.status(400).json({ error: 'Request body must be valid JSON.' });
      return;
    }
    if (error instanceof OrderError) {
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
