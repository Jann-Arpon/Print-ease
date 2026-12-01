import test from 'node:test';
import assert from 'node:assert/strict';
import { Decimal128, ObjectId } from 'mongodb';
import {
  acceptPendingOrder,
  calculateTarpaulinUnitPriceCents,
  deleteOrder,
  prepareOrderDraft,
  rejectPendingOrder
} from '../src/order-service.js';

const checkout = (overrides = {}) => ({
  customerName: 'Sample Customer',
  customerPhone: '09171234567',
  items: [{
    formId: 'paperOrderForm',
    options: {
      paperType: 'plain',
      paperSize: 'A4 (8.27 × 11.69 in)',
      printColor: 'Black and white',
      printSides: 'Single-sided',
      copies: '2'
    },
    pdfPageCount: 3,
    summary: [
      { label: 'PDF pages', value: '3' },
      { label: 'Estimated price', value: '₱0.01' }
    ]
  }],
  ...overrides
});

const pdfFile = {
  mimetype: 'application/pdf',
  originalname: 'design.pdf',
  size: 1024
};

const createDatabase = ({ paperPrice = '2.00', tarpPrice = '15.00' } = {}) => ({
  collection(name) {
    return {
      async findOne(query) {
        if (name === 'PrintOption') {
          return {
            _id: new ObjectId(),
            Price: Decimal128.fromString(paperPrice)
          };
        }
        if (name === 'Merchandise' && query.ProductName === 'Custom Tarpaulin (per sq. ft.)') {
          return {
            _id: new ObjectId(),
            BasePrice: Decimal128.fromString(tarpPrice),
            AvailabilityStatus: 'Available'
          };
        }
        return null;
      }
    };
  }
});

test('paper checkout prices from the database catalog, not the client summary', async () => {
  const draft = await prepareOrderDraft(
    createDatabase(),
    checkout(),
    [pdfFile]
  );

  assert.equal(draft.items[0].quantity, 6);
  assert.equal(draft.items[0].unitPriceCents, 200);
  assert.equal(draft.items[0].subtotalCents, 1200);
  assert.equal(draft.totalCents, 1200);
});

test('custom tarp pricing uses dimensions, catalog rate, and quantity', async () => {
  const tarpCheckout = checkout({
    items: [{
      formId: 'tarpOrderForm',
      options: { width: '3', height: '2', quantity: '2', comments: '' },
      summary: [{ label: 'Estimated price', value: 'wrong client value' }]
    }]
  });
  const tarpFiles = [{
    mimetype: 'image/png',
    originalname: 'tarp.png',
    size: 2048
  }];
  const draft = await prepareOrderDraft(createDatabase(), tarpCheckout, tarpFiles);

  assert.equal(calculateTarpaulinUnitPriceCents(3, 2, 1500), 9000);
  assert.equal(draft.items[0].quantity, 2);
  assert.equal(draft.items[0].unitPriceCents, 9000);
  assert.equal(draft.totalCents, 18000);
});

test('checkout rejects unsupported services instead of accepting arbitrary cart data', async () => {
  await assert.rejects(
    prepareOrderDraft(createDatabase(), checkout({
      items: [{
        formId: 'mugOrderForm',
        options: {},
        summary: []
      }]
    }), [pdfFile]),
    /not currently supported/
  );
});

test('checkout requires a reachable design file for every cart item', async () => {
  await assert.rejects(
    prepareOrderDraft(createDatabase(), checkout(), []),
    /Each cart item must include its design file/
  );
});

test('accepting a pending order adds it to the queue exactly once', async () => {
  const orderId = new ObjectId();
  const state = {
    order: { _id: orderId, OrderStatus: 'Pending' },
    queue: [],
    queuePosition: 4
  };
  const database = {
    collection(name) {
      if (name === 'Orders') {
        return {
          async findOne(filter) {
            return filter.OrderStatus
              ? state.order.OrderStatus === filter.OrderStatus ? state.order : null
              : state.order;
          },
          async updateOne(_filter, update) {
            Object.assign(state.order, update.$set);
            return { modifiedCount: 1 };
          }
        };
      }
      if (name === 'QueueSequence') {
        return {
          async updateOne() {
            state.queuePosition += 1;
          },
          async findOne() {
            return { value: state.queuePosition };
          }
        };
      }
      if (name === 'Queue') {
        return {
          async insertOne(entry) {
            state.queue.push(entry);
          }
        };
      }
      throw new Error(`Unexpected collection: ${name}`);
    }
  };
  const client = {
    startSession() {
      return {
        async withTransaction(operation) {
          await operation();
        },
        async endSession() {}
      };
    }
  };

  const result = await acceptPendingOrder({
    client,
    database,
    orderId,
    adminUsername: 'admin'
  });

  assert.equal(result.status, 'Queued');
  assert.equal(result.queuePosition, 5);
  assert.equal(state.order.OrderStatus, 'Queued');
  assert.equal(state.queue.length, 1);
  assert.equal(state.queue[0].QueueStatus, 'Waiting');

  await assert.rejects(
    acceptPendingOrder({ client, database, orderId, adminUsername: 'admin' }),
    error => error.statusCode === 409
  );
  assert.equal(state.queue.length, 1);
});

test('rejecting an order marks it rejected without deleting its record', async () => {
  const orderId = new ObjectId();
  const state = { order: { _id: orderId, OrderStatus: 'Pending' } };
  const database = {
    collection(name) {
      if (name !== 'Orders') {
        throw new Error(`Unexpected collection: ${name}`);
      }
      return {
        async findOne(filter) {
          return filter.OrderStatus
            ? state.order.OrderStatus === filter.OrderStatus ? state.order : null
            : state.order;
        },
        async updateOne(_filter, update) {
          if (state.order.OrderStatus !== 'Pending') {
            return { modifiedCount: 0 };
          }
          Object.assign(state.order, update.$set);
          return { modifiedCount: 1 };
        }
      };
    }
  };
  const client = {
    startSession() {
      return {
        async withTransaction(operation) {
          await operation();
        },
        async endSession() {}
      };
    }
  };

  const result = await rejectPendingOrder({
    client,
    database,
    orderId,
    adminUsername: 'admin'
  });

  assert.equal(result.status, 'Rejected');
  assert.equal(state.order.OrderStatus, 'Cancelled');
  assert.ok(state.order.RejectedAt instanceof Date);
  assert.equal(state.order.RejectedBy, 'admin');
  await assert.rejects(
    rejectPendingOrder({ client, database, orderId, adminUsername: 'admin' }),
    error => error.statusCode === 409
  );
});

test('deleting an order removes its related records and guest customer', async () => {
  const orderId = new ObjectId();
  const userId = new ObjectId();
  const itemId = new ObjectId();
  const state = {
    order: { _id: orderId, UserID: userId },
    items: [{ _id: itemId, OrderID: orderId }],
    files: [{
      OrderItemID: itemId,
      CloudinaryPublicId: 'printease/orders/order/item-1',
      FileType: 'application/pdf'
    }],
    payments: [{ OrderID: orderId }],
    queue: [{ OrderID: orderId }],
    user: { _id: userId, IsGuestCheckout: true }
  };
  const matchesIds = (value, ids) => ids.$in.some(id => id.equals(value));
  const database = {
    collection(name) {
      if (name === 'Orders') {
        return {
          async findOne() {
            return state.order;
          },
          async deleteOne() {
            state.order = null;
            return { deletedCount: 1 };
          },
          async countDocuments() {
            return state.order ? 1 : 0;
          }
        };
      }
      if (name === 'OrderItem') {
        return {
          find() {
            return { async toArray() { return state.items; } };
          },
          async deleteMany() {
            state.items = [];
          }
        };
      }
      if (name === 'OrderFile') {
        return {
          find() {
            return { async toArray() { return state.files; } };
          },
          async deleteMany(filter) {
            state.files = state.files.filter(file => !matchesIds(file.OrderItemID, filter.OrderItemID));
          }
        };
      }
      if (name === 'Payment') {
        return {
          async deleteMany() {
            state.payments = [];
          }
        };
      }
      if (name === 'Queue') {
        return {
          async deleteMany() {
            state.queue = [];
          }
        };
      }
      if (name === 'User') {
        return {
          async findOne() {
            return state.user;
          },
          async deleteOne() {
            state.user = null;
          }
        };
      }
      throw new Error(`Unexpected collection: ${name}`);
    }
  };
  const client = {
    startSession() {
      return {
        async withTransaction(operation) {
          await operation();
        },
        async endSession() {}
      };
    }
  };

  const result = await deleteOrder({ client, database, orderId });

  assert.deepEqual(result.assets, [{
    publicId: 'printease/orders/order/item-1',
    resourceType: 'raw'
  }]);
  assert.equal(state.order, null);
  assert.equal(state.items.length, 0);
  assert.equal(state.files.length, 0);
  assert.equal(state.payments.length, 0);
  assert.equal(state.queue.length, 0);
  assert.equal(state.user, null);
});
