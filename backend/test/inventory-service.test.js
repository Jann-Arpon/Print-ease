import test from 'node:test';
import assert from 'node:assert/strict';
import { Long, ObjectId } from 'mongodb';
import {
  createInventoryItem,
  deleteInventoryItem,
  InventoryError,
  listInventoryItems,
  updateInventoryItem
} from '../src/inventory-service.js';

const validItem = (overrides = {}) => ({
  itemName: 'Vellum Paper - A4',
  itemCategory: 'Paper',
  quantityInStock: 200,
  reorderLevel: 40,
  ...overrides
});

test('inventory list reads InventoryItem records and returns sorted API items', async () => {
  const itemId = new ObjectId();
  let sort;
  const database = {
    collection(name) {
      assert.equal(name, 'InventoryItem');
      return {
        find(filter) {
          assert.deepEqual(filter, {});
          return {
            sort(value) {
              sort = value;
              return this;
            },
            async toArray() {
              return [{
                _id: itemId,
                ItemName: 'Vellum Paper - A4',
                ItemCategory: 'Paper',
                QuantityInStock: 200,
                ReorderLevel: 40,
                LastUpdated: new Date('2026-11-17T06:10:38.941Z')
              }];
            }
          };
        }
      };
    }
  };

  const items = await listInventoryItems(database);
  assert.deepEqual(sort, { ItemCategory: 1, ItemName: 1 });
  assert.deepEqual(items[0], {
    id: itemId.toHexString(),
    itemName: 'Vellum Paper - A4',
    itemCategory: 'Paper',
    quantityInStock: 200,
    reorderLevel: 40,
    lastUpdated: new Date('2026-11-17T06:10:38.941Z')
  });
});

test('creating and updating inventory writes the MongoDB schema fields', async () => {
  const itemId = new ObjectId();
  let stored;
  const database = {
    collection(name) {
      assert.equal(name, 'InventoryItem');
      return {
        async insertOne(item) {
          stored = { ...item, _id: itemId };
          return { insertedId: itemId };
        },
        async updateOne(filter, update) {
          assert.equal(filter._id, itemId);
          Object.assign(stored, update.$set);
          return { matchedCount: 1 };
        }
      };
    }
  };

  const created = await createInventoryItem(database, validItem({
    itemName: '  Vellum Paper - A4  ',
    itemCategory: ' Paper '
  }));
  assert.equal(stored.ItemName, 'Vellum Paper - A4');
  assert.equal(stored.ItemCategory, 'Paper');
  assert.equal(stored.QuantityInStock, 200);
  assert.equal(stored.ReorderLevel, 40);
  assert.ok(stored.LastUpdated instanceof Date);
  assert.equal(created.id, itemId.toHexString());

  const updated = await updateInventoryItem(database, itemId, validItem({
    quantityInStock: 300,
    reorderLevel: 50
  }));
  assert.equal(stored.QuantityInStock, 300);
  assert.equal(stored.ReorderLevel, 50);
  assert.equal(updated.quantityInStock, 300);
  assert.ok(stored.LastUpdated instanceof Date);
});

test('large safe inventory counts use BSON Long and invalid fields are rejected', async () => {
  let stored;
  const database = {
    collection() {
      return {
        async insertOne(item) {
          stored = item;
          return { insertedId: new ObjectId() };
        }
      };
    }
  };
  await createInventoryItem(database, validItem({
    quantityInStock: 2_147_483_648
  }));
  assert.ok(Long.isLong(stored.QuantityInStock));
  assert.equal(stored.QuantityInStock.toNumber(), 2_147_483_648);

  const inkItem = await createInventoryItem(database, validItem({
    itemName: 'Ink (mL)',
    itemCategory: 'Ink',
    quantityInStock: 250,
    reorderLevel: 40
  }));
  assert.equal(stored.QuantityInStock, 250);
  assert.equal(inkItem.quantityInStock, 250);

  await assert.rejects(
    createInventoryItem(database, validItem({ quantityInStock: -1 })),
    error => error instanceof InventoryError && error.statusCode === 400
  );
  await assert.rejects(
    createInventoryItem(database, validItem({
      itemCategory: 'Paper',
      quantityInStock: 1.5
    })),
    error => error instanceof InventoryError && error.statusCode === 400
  );
  await assert.rejects(
    createInventoryItem(database, validItem({
      itemCategory: 'Ink',
      quantityInStock: 1.0001
    })),
    error => error instanceof InventoryError && error.statusCode === 400
  );
  await assert.rejects(
    createInventoryItem(database, validItem({
      itemCategory: 'Tarpaulin',
      quantityInStock: 1.5
    })),
    error => error instanceof InventoryError && error.statusCode === 400
  );
  await assert.rejects(
    createInventoryItem(database, validItem({ itemName: '  ' })),
    error => error instanceof InventoryError && error.statusCode === 400
  );
});

test('deleting inventory removes the selected record and reports missing records', async () => {
  const itemId = new ObjectId();
  let removed = false;
  const database = {
    collection(name) {
      assert.equal(name, 'InventoryItem');
      return {
        async deleteOne(filter) {
          assert.equal(filter._id, itemId);
          const deletedCount = removed ? 0 : 1;
          removed = true;
          return { deletedCount };
        }
      };
    }
  };

  assert.deepEqual(await deleteInventoryItem(database, itemId), { deleted: true });
  await assert.rejects(
    deleteInventoryItem(database, itemId),
    error => error instanceof InventoryError && error.statusCode === 404
  );
});
