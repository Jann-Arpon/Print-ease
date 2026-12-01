import 'dotenv/config';
import { MongoClient } from 'mongodb';
import { hashAdminPassword } from '../src/admin-auth.js';

const username = process.env.ADMIN_USERNAME;
const password = process.env.ADMIN_PASSWORD;
if (!username || !password || username.length > 200 || password.length > 200) {
  throw new Error('Set a non-empty ADMIN_USERNAME and ADMIN_PASSWORD (up to 200 characters) in backend/.env.');
}

const mongoUri = process.env.MONGODB_URI;
const databaseName = process.env.MONGODB_DATABASE;
if (!mongoUri || !databaseName) {
  throw new Error('Set MONGODB_URI and MONGODB_DATABASE in backend/.env.');
}

const client = new MongoClient(mongoUri);
try {
  await client.connect();
  const admins = client.db(databaseName).collection('AdminUsers');
  await admins.createIndex({ Username: 1 }, { unique: true });

  const existingAdmin = await admins.findOne({ Username: username }, { projection: { _id: 1 } });
  if (existingAdmin) {
    console.log('That admin account already exists; no changes were made.');
  } else {
    await admins.insertOne({
      Username: username,
      PasswordHash: await hashAdminPassword(password),
      IsActive: true,
      CreatedAt: new Date()
    });
    console.log('Admin account created in MongoDB. Remove ADMIN_USERNAME and ADMIN_PASSWORD from backend/.env.');
  }
} finally {
  await client.close();
}
