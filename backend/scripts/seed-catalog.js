import 'dotenv/config';
import { Decimal128, MongoClient } from 'mongodb';

const mongoUri = process.env.MONGODB_URI;
const databaseName = process.env.MONGODB_DATABASE;

if (!mongoUri || !databaseName) {
  throw new Error('Set MONGODB_URI and MONGODB_DATABASE in backend/.env first.');
}

const client = new MongoClient(mongoUri);
try {
  await client.connect();
  const database = client.db(databaseName);
  const result = await database.collection('Merchandise').updateOne(
    { ProductName: 'Custom Tarpaulin (per sq. ft.)' },
    {
      $setOnInsert: {
        ProductName: 'Custom Tarpaulin (per sq. ft.)',
        Description: 'Custom dimensions; base rate is ₱15 per square foot.',
        BasePrice: Decimal128.fromString('15.00'),
        AvailabilityStatus: 'Available',
        InventoryID: null
      }
    },
    { upsert: true }
  );
  console.log(result.upsertedCount
    ? 'Custom tarpaulin catalog item created.'
    : 'Custom tarpaulin catalog item already exists.');
} finally {
  await client.close();
}
