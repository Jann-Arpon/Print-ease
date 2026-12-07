import { Decimal128, Long } from 'mongodb';

const maximumSafeInteger = Number.MAX_SAFE_INTEGER;
const maximumInt32 = 2_147_483_647;

export class InventoryError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = 'InventoryError';
    this.statusCode = statusCode;
  }
}

const toSafeNumber = value => {
  const number = typeof value === 'number' ? value : Number(value?.toString());
  if (!Number.isFinite(number) || number < 0 || number > maximumSafeInteger) {
    throw new InventoryError('An inventory record contains an invalid stock number.', 500);
  }
  return number;
};

const toBsonStockNumber = value => {
  if (!Number.isInteger(value)) {
    return Decimal128.fromString(value.toFixed(3));
  }
  return value > maximumInt32 ? Long.fromNumber(value) : value;
};

const parseInventoryFields = input => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new InventoryError('Inventory details are required.');
  }
  const { itemName, itemCategory, quantityInStock, reorderLevel } = input;
  if (typeof itemName !== 'string' || !itemName.trim() || itemName.trim().length > 120) {
    throw new InventoryError('Item name is required and must be 120 characters or fewer.');
  }
  if (typeof itemCategory !== 'string' || !itemCategory.trim() || itemCategory.trim().length > 60) {
    throw new InventoryError('Category is required and must be 60 characters or fewer.');
  }
  const allowsFractions = ['ink', 'tarpaulin'].includes(itemCategory.trim().toLowerCase());
  for (const [label, value] of [
    ['Stock quantity', quantityInStock],
    ['Reorder level', reorderLevel]
  ]) {
    const isValidValue = allowsFractions
      ? Number.isFinite(value)
        && Number(value.toFixed(3)) === value
        && value >= 0
        && value <= maximumSafeInteger
      : Number.isSafeInteger(value) && value >= 0 && value <= maximumSafeInteger;
    if (!isValidValue) {
      const precision = allowsFractions
        ? 'a non-negative number with up to 3 decimal places'
        : 'a non-negative whole number';
      throw new InventoryError(`${label} must be ${precision}.`);
    }
  }

  return {
    ItemName: itemName.trim(),
    ItemCategory: itemCategory.trim(),
    QuantityInStock: toBsonStockNumber(quantityInStock),
    ReorderLevel: toBsonStockNumber(reorderLevel)
  };
};

const toApiItem = item => ({
  id: item._id.toHexString(),
  itemName: item.ItemName,
  itemCategory: item.ItemCategory,
  quantityInStock: toSafeNumber(item.QuantityInStock),
  reorderLevel: toSafeNumber(item.ReorderLevel),
  lastUpdated: item.LastUpdated
});

export const listInventoryItems = async database => {
  const items = await database.collection('InventoryItem')
    .find({})
    .sort({ ItemCategory: 1, ItemName: 1 })
    .toArray();
  return items.map(toApiItem);
};

export const createInventoryItem = async (database, input) => {
  const fields = parseInventoryFields(input);
  const item = { ...fields, LastUpdated: new Date() };
  const result = await database.collection('InventoryItem').insertOne(item);
  return toApiItem({ ...item, _id: result.insertedId });
};

export const updateInventoryItem = async (database, itemId, input) => {
  const fields = parseInventoryFields(input);
  const item = { ...fields, LastUpdated: new Date() };
  const result = await database.collection('InventoryItem').updateOne(
    { _id: itemId },
    { $set: item }
  );
  if (!result.matchedCount) {
    throw new InventoryError('Inventory item not found.', 404);
  }
  return toApiItem({ ...item, _id: itemId });
};

export const deleteInventoryItem = async (database, itemId) => {
  const result = await database.collection('InventoryItem').deleteOne({ _id: itemId });
  if (!result.deletedCount) {
    throw new InventoryError('Inventory item not found.', 404);
  }
  return { deleted: true };
};
