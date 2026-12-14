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
  const catalogItems = [
    {
      productName: 'Custom Tarpaulin (per sq. ft.)',
      description: 'Custom dimensions; base rate is ₱15 per square foot.',
      basePrice: '15.00'
    },
    {
      productName: 'Mug Printing - Standard',
      description: 'Standard 8 x 3.5 in mug printing.',
      basePrice: '200.00'
    },
    {
      productName: 'Eraser Small',
      description: 'Small eraser.',
      basePrice: '5.00'
    },
    {
      productName: 'Flex Stick Ballpen',
      description: 'Flex stick ballpen.',
      basePrice: '10.00'
    },
    {
      productName: 'Mongol 2 Pencil',
      description: 'Mongol 2 pencil.',
      basePrice: '15.00'
    },
    {
      productName: 'Envelope Small',
      description: 'Small envelope.',
      basePrice: '5.00'
    },
    {
      productName: 'Envelope Long',
      description: 'Long envelope.',
      basePrice: '10.00'
    },
    {
      productName: 'Folder Short',
      description: 'Short folder.',
      basePrice: '10.00'
    },
    {
      productName: 'Folder Long',
      description: 'Long folder.',
      basePrice: '15.00'
    }
  ];
  for (const item of catalogItems) {
    const result = await database.collection('Merchandise').updateOne(
      { ProductName: item.productName },
      {
        $setOnInsert: {
          ProductName: item.productName,
          Description: item.description,
          BasePrice: Decimal128.fromString(item.basePrice),
          AvailabilityStatus: 'Available',
          InventoryID: null
        }
      },
      { upsert: true }
    );
    console.log(result.upsertedCount
      ? `${item.productName} catalog item created.`
      : `${item.productName} catalog item already exists.`);
  }
} finally {
  await client.close();
}
