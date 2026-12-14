import 'dotenv/config';
import { Decimal128, Long, MongoClient } from 'mongodb';

const mongoUri = process.env.MONGODB_URI;
const databaseName = process.env.MONGODB_DATABASE;

if (!mongoUri || !databaseName) {
  throw new Error('Set MONGODB_URI and MONGODB_DATABASE in backend/.env first.');
}

const client = new MongoClient(mongoUri);
try {
  await client.connect();
  const database = client.db(databaseName);
  const inventoryCollection = database.collection('InventoryItem');
  const printOptions = [
    { PaperSize: 'A4', PaperType: 'Photopaper', ColorMode: 'Colored', Price: '40.00' },
    { PaperSize: 'A4', PaperType: 'Sticker', ColorMode: 'Colored', Price: '40.00' }
  ];
  for (const option of printOptions) {
    const result = await database.collection('PrintOption').updateOne(
      {
        PaperSize: option.PaperSize,
        PaperType: option.PaperType,
        ColorMode: option.ColorMode
      },
      {
        $setOnInsert: {
          ...option,
          Price: Decimal128.fromString(option.Price)
        }
      },
      { upsert: true }
    );
    console.log(result.upsertedCount
      ? `${option.PaperType} A4 print option created.`
      : `${option.PaperType} A4 print option already exists.`);
  }

  const catalogItems = [
    {
      productName: 'Custom Tarpaulin (per sq. ft.)',
      description: 'Custom dimensions; base rate is ₱15 per square foot.',
      basePrice: '15.00',
      inventoryItemName: 'Tarpaulin Material (sq ft)',
      inventoryItemCategory: 'Tarpaulin'
    },
    {
      productName: 'Mug Printing - Standard',
      description: 'Standard 8 x 3.5 in mug printing.',
      basePrice: '200.00',
      inventoryItemName: 'Blank Mug - Standard',
      inventoryItemCategory: 'Mug'
    },
    {
      productName: 'Eraser Small',
      description: 'Small eraser.',
      basePrice: '5.00',
      inventoryItemName: 'Normal Eraser - Small'
    },
    {
      productName: 'Flex Stick Ballpen',
      description: 'Flex stick ballpen.',
      basePrice: '10.00',
      inventoryItemName: 'Flex Stick Ballpen'
    },
    {
      productName: 'Mongol 2 Pencil',
      description: 'Mongol 2 pencil.',
      basePrice: '15.00',
      inventoryItemName: 'Mongol 2 Pencil'
    },
    {
      productName: 'Envelope Small',
      description: 'Small envelope.',
      basePrice: '5.00',
      inventoryItemName: 'Envelope Small'
    },
    {
      productName: 'Envelope Long',
      description: 'Long envelope.',
      basePrice: '10.00',
      inventoryItemName: 'Envelope Long'
    },
    {
      productName: 'Folder Short',
      description: 'Short folder.',
      basePrice: '10.00',
      inventoryItemName: 'Folder Short'
    },
    {
      productName: 'Folder Long',
      description: 'Long folder.',
      basePrice: '15.00',
      inventoryItemName: 'Colored Folder - Long'
    },
    {
      productName: 'Brochure - One-sided',
      description: 'Custom A4 brochure printed on C2S paper, one side.',
      basePrice: '40.00',
      inventoryItemName: 'C2S Paper - A4',
      inventoryItemCategory: 'Paper'
    },
    {
      productName: 'Brochure - Back-to-back',
      description: 'Custom A4 brochure printed on C2S paper, both sides.',
      basePrice: '80.00',
      inventoryItemName: 'C2S Paper - A4',
      inventoryItemCategory: 'Paper'
    },
    {
      productName: 'Custom Flyer - One-sided',
      description: 'Custom A4 flyer printed on C2S paper, one side.',
      basePrice: '40.00',
      inventoryItemName: 'C2S Paper - A4',
      inventoryItemCategory: 'Paper'
    },
    {
      productName: 'Custom Flyer - Back-to-back',
      description: 'Custom A4 flyer printed on C2S paper, both sides.',
      basePrice: '80.00',
      inventoryItemName: 'C2S Paper - A4',
      inventoryItemCategory: 'Paper'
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

    if (!item.inventoryItemName) {
      continue;
    }

    const inventoryItemCategory = item.inventoryItemCategory || 'Stationery';
    const inventoryMatches = await inventoryCollection.find({
      ItemName: item.inventoryItemName,
      ItemCategory: inventoryItemCategory
    }).toArray();
    if (inventoryMatches.length > 1) {
      throw new Error(`More than one Stationery inventory record matches "${item.inventoryItemName}".`);
    }

    let inventoryItem = inventoryMatches[0];
    if (!inventoryItem) {
      const otherCategoryMatch = await inventoryCollection.findOne({
        ItemName: item.inventoryItemName
      });
      if (otherCategoryMatch) {
        throw new Error(`"${item.inventoryItemName}" exists in a different inventory category.`);
      }
      const stockItem = {
        ItemName: item.inventoryItemName,
        ItemCategory: inventoryItemCategory,
        QuantityInStock: Long.fromNumber(0),
        ReorderLevel: Long.fromNumber(0),
        LastUpdated: new Date()
      };
      const inserted = await inventoryCollection.insertOne(stockItem);
      inventoryItem = { ...stockItem, _id: inserted.insertedId };
      console.log(`${item.inventoryItemName} inventory record created with zero stock; enter the actual count in the admin inventory tab.`);
    }

    const product = await database.collection('Merchandise').findOne({
      ProductName: item.productName
    });
    if (product.InventoryID && !product.InventoryID.equals(inventoryItem._id)) {
      throw new Error(`${item.productName} is already linked to a different inventory item.`);
    }
    if (!product.InventoryID) {
      await database.collection('Merchandise').updateOne(
        { _id: product._id, InventoryID: null },
        { $set: { InventoryID: inventoryItem._id } }
      );
      console.log(`${item.productName} linked to ${item.inventoryItemName} inventory.`);
    }
  }
} finally {
  await client.close();
}
