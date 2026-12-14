import { createHash } from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Decimal128, ObjectId } from 'mongodb';
import { PDFDocument } from 'pdf-lib';
import {
  advanceProductionOrder,
  acceptPendingOrder,
  cancelOrderWithTrackingToken,
  calculateTarpaulinUnitPriceCents,
  createPendingOrder,
  deleteOrder,
  getAvailableOrderTrackingTokens,
  getOrderTrackingSummaries,
  getOrderTrackingStatus,
  listAdminOrders,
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

const createPdfFile = async (pageCount, originalname) => {
  const document = await PDFDocument.create();
  for (let pageNumber = 0; pageNumber < pageCount; pageNumber += 1) {
    document.addPage([612, 792]);
  }
  const buffer = Buffer.from(await document.save());
  return {
    mimetype: 'application/pdf',
    originalname,
    size: buffer.length,
    buffer
  };
};

const inkStockItems = (quantities = {}) => (
  ['Black', 'Cyan', 'Magenta', 'Yellow'].map(color => ({
    _id: new ObjectId(),
    ItemName: `${color} Ink (mL)`,
    ItemCategory: 'Ink',
    QuantityInStock: quantities[color] ?? 10
  }))
);

const createDatabase = ({
  paperPrice = '2.00',
  tarpPrice = '15.00',
  mugPrice = '200.00',
  printOptionPrices = {
    Photopaper: '40.00',
    Sticker: '40.00'
  },
  marketingPrices = {
    'Custom Flyer - One-sided': '40.00',
    'Custom Flyer - Back-to-back': '80.00',
    'Brochure - One-sided': '40.00',
    'Brochure - Back-to-back': '80.00'
  },
  retailPrices = {
    'Eraser Small': '5.00',
    'Flex Stick Ballpen': '10.00',
    'Mongol 2 Pencil': '15.00',
    'Envelope Small': '5.00',
    'Envelope Long': '10.00',
    'Folder Short': '10.00',
    'Folder Long': '15.00'
  }
} = {}) => ({
  collection(name) {
    return {
      async findOne(query) {
        if (name === 'PrintOption') {
          return {
            _id: new ObjectId(),
            Price: Decimal128.fromString(
              printOptionPrices[query.PaperType] || paperPrice
            )
          };
        }
        if (name === 'Merchandise' && marketingPrices[query.ProductName]) {
          return {
            _id: new ObjectId(),
            BasePrice: Decimal128.fromString(marketingPrices[query.ProductName]),
            AvailabilityStatus: 'Available'
          };
        }
        if (name === 'Merchandise' && query.ProductName === 'Custom Tarpaulin (per sq. ft.)') {
          return {
            _id: new ObjectId(),
            BasePrice: Decimal128.fromString(tarpPrice),
            AvailabilityStatus: 'Available'
          };
        }
        if (name === 'Merchandise' && query.ProductName === 'Mug Printing - Standard') {
          return {
            _id: new ObjectId(),
            BasePrice: Decimal128.fromString(mugPrice),
            AvailabilityStatus: 'Available'
          };
        }
        if (name === 'Merchandise' && retailPrices[query.ProductName]) {
          return {
            _id: new ObjectId(),
            BasePrice: Decimal128.fromString(retailPrices[query.ProductName]),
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
  assert.equal(draft.paymentMethod, 'GCash');
});

test('picture printing uses the A4 photo-paper database price and keeps the selected layout', async () => {
  const pictureFile = {
    mimetype: 'image/jpeg',
    originalname: 'picture.jpg',
    size: 2048
  };
  const draft = await prepareOrderDraft(createDatabase(), checkout({
    items: [{
      formId: 'pictureOrderForm',
      options: {
        paperType: 'photo',
        pictureLayout: 'mixed',
        comments: 'Crop carefully'
      },
      summary: [
        { label: 'Photo layout', value: '5 large and 4 small prints' },
        { label: 'Estimated price', value: '₱0.01' }
      ]
    }]
  }), [pictureFile]);

  assert.equal(draft.items[0].itemType, 'Printing');
  assert.equal(draft.items[0].productName, 'Picture printing');
  assert.equal(draft.items[0].quantity, 1);
  assert.equal(draft.items[0].unitPriceCents, 4000);
  assert.equal(draft.items[0].options.paperType, 'photo');
  assert.equal(draft.items[0].options.pictureLayout, 'mixed');
  assert.equal(draft.items[0].file, pictureFile);
});

test('sticker checkout prices every uploaded PDF sheet from the database', async () => {
  const stickerFile = {
    mimetype: 'application/pdf',
    originalname: 'stickers.pdf',
    size: 2048
  };
  const draft = await prepareOrderDraft(createDatabase(), checkout({
    items: [{
      formId: 'stickerOrderForm',
      pdfPageCount: 2,
      options: {
        paperType: 'sticker',
        paperSize: 'A4 (210 × 297 mm)',
        copies: '3',
        comments: ''
      },
      summary: [{ label: 'PDF pages', value: '2' }]
    }]
  }), [stickerFile]);

  assert.equal(draft.items[0].itemType, 'Printing');
  assert.equal(draft.items[0].quantity, 6);
  assert.equal(draft.items[0].unitPriceCents, 4000);
  assert.equal(draft.items[0].subtotalCents, 24000);
  assert.equal(draft.items[0].options.paperType, 'sticker');
  assert.equal(draft.items[0].options.pdfPageCount, '2');
  assert.equal(draft.items[0].file, stickerFile);
});

test('flyer and brochure checkout persist uploaded designs and use their database variants', async () => {
  const flyerFile = {
    mimetype: 'image/png',
    originalname: 'flyer.png',
    size: 2048
  };
  const brochureFile = await createPdfFile(2, 'brochure.pdf');
  const draft = await prepareOrderDraft(createDatabase(), checkout({
    items: [
      {
        formId: 'flyerOrderForm',
        options: {
          paperType: 'c2s',
          paperSize: 'A4 (210 × 297 mm)',
          printSides: 'Front page only',
          copies: '2',
          comments: ''
        },
        summary: [{ label: 'PDF pages', value: '1' }]
      },
      {
        formId: 'brochureOrderForm',
        pdfPageCount: 2,
        options: {
          paperType: 'c2s',
          paperSize: 'A4 (210 × 297 mm)',
          copies: '3',
          comments: ''
        },
        summary: [{ label: 'PDF pages', value: '2' }]
      }
    ]
  }), [flyerFile, brochureFile]);

  assert.equal(draft.items[0].productName, 'Flyer printing');
  assert.equal(draft.items[0].merchandiseId instanceof ObjectId, true);
  assert.equal(draft.items[0].quantity, 2);
  assert.equal(draft.items[0].unitPriceCents, 4000);
  assert.equal(draft.items[0].subtotalCents, 8000);
  assert.equal(draft.items[0].options.customPrintService, 'flyer');
  assert.equal(draft.items[0].file, flyerFile);
  assert.equal(draft.items[1].productName, 'Brochure printing');
  assert.equal(draft.items[1].quantity, 3);
  assert.equal(draft.items[1].unitPriceCents, 8000);
  assert.equal(draft.items[1].subtotalCents, 24000);
  assert.equal(draft.items[1].options.customPrintService, 'brochure');
  assert.equal(draft.items[1].options.printSides, 'Back to back');
  assert.equal(draft.items[1].file, brochureFile);
  assert.equal(draft.totalCents, 32000);
});

test('one-page brochures automatically use the front-only catalog option', async () => {
  const brochureFile = await createPdfFile(1, 'one-page-brochure.pdf');
  const draft = await prepareOrderDraft(createDatabase(), checkout({
    items: [{
      formId: 'brochureOrderForm',
      pdfPageCount: 2,
      options: {
        paperType: 'c2s',
        paperSize: 'A4 (210 × 297 mm)',
        copies: '1'
      },
      summary: [{ label: 'PDF pages', value: '2' }]
    }]
  }), [brochureFile]);

  assert.equal(draft.items[0].unitPriceCents, 4000);
  assert.equal(draft.items[0].options.printSides, 'Front page only');
  assert.equal(draft.items[0].options.pdfPageCount, '1');
  assert.equal(draft.items[0].options.uploadedPdfPageCount, '1');
  assert.deepEqual(draft.items[0].summary.find(row => row.label === 'PDF pages'), {
    label: 'PDF pages',
    value: '1'
  });
  assert.equal(draft.items[0].summary.find(row => row.label === 'Pages printed').value, 'Page 1 only (front)');
});

test('brochures trim PDFs over two pages to the first two pages automatically', async () => {
  const brochureFile = await createPdfFile(3, 'long-brochure.pdf');
  const originalSize = brochureFile.size;
  const draft = await prepareOrderDraft(createDatabase(), checkout({
    items: [{
      formId: 'brochureOrderForm',
      pdfPageCount: 1,
      options: {
        paperType: 'c2s',
        paperSize: 'A4 (210 × 297 mm)',
        printSides: 'Front page only',
        copies: '2'
      },
      summary: [{ label: 'PDF pages', value: '1' }]
    }]
  }), [brochureFile]);
  const storedPdf = await PDFDocument.load(draft.items[0].file.buffer);

  assert.equal(storedPdf.getPageCount(), 2);
  assert.ok(draft.items[0].file.size < originalSize);
  assert.equal(draft.items[0].quantity, 2);
  assert.equal(draft.items[0].unitPriceCents, 8000);
  assert.equal(draft.items[0].options.printSides, 'Back to back');
  assert.equal(draft.items[0].options.pdfPageCount, '2');
  assert.equal(draft.items[0].options.uploadedPdfPageCount, '3');
  assert.deepEqual(draft.items[0].summary.find(row => row.label === 'PDF pages'), {
    label: 'PDF pages',
    value: '3'
  });
  assert.equal(
    draft.items[0].summary.find(row => row.label === 'Pages printed').value,
    'Pages 1-2; 1 extra page ignored'
  );
});

test('brochure checkout rejects image uploads', async () => {
  const imageFile = {
    mimetype: 'image/png',
    originalname: 'brochure.png',
    size: 2048
  };

  await assert.rejects(
    prepareOrderDraft(createDatabase(), checkout({
      items: [{
        formId: 'brochureOrderForm',
        options: {},
        summary: []
      }]
    }), [imageFile]),
    /wrong file type for its print service/
  );
});

test('marketing print checkout rejects page counts that do not match the print sides', async () => {
  await assert.rejects(
    prepareOrderDraft(createDatabase(), checkout({
      items: [{
        formId: 'flyerOrderForm',
        pdfPageCount: 1,
        options: {
          paperType: 'c2s',
          paperSize: 'A4',
          printSides: 'Back to back',
          copies: '1'
        },
        summary: [{ label: 'PDF pages', value: '1' }]
      }]
    }), [pdfFile]),
    /Back to back printing requires a two-page PDF/
  );
});

test('checkout defaults to online payment and rejects in-person or unknown methods', async () => {
  const defaultDraft = await prepareOrderDraft(
    createDatabase(),
    checkout(),
    [pdfFile]
  );
  assert.equal(defaultDraft.paymentMethod, 'GCash');

  const onlineDraft = await prepareOrderDraft(
    createDatabase(),
    checkout({ paymentMethod: 'GCash' }),
    [pdfFile]
  );
  assert.equal(onlineDraft.paymentMethod, 'GCash');

  await assert.rejects(
    prepareOrderDraft(
      createDatabase(),
      checkout({ paymentMethod: 'Pay in Person' }),
      [pdfFile]
    ),
    /Choose a valid payment method/
  );
  await assert.rejects(
    prepareOrderDraft(
      createDatabase(),
      checkout({ paymentMethod: 'UnverifiedGateway' }),
      [pdfFile]
    ),
    /Choose a valid payment method/
  );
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

test('standard mug checkout uses the catalog price and validates quantity', async () => {
  const mugFile = {
    mimetype: 'image/png',
    originalname: 'mug.png',
    size: 2048
  };
  const mugItem = {
    formId: 'mugOrderForm',
    options: { mugType: 'Standard', quantity: '3' },
    summary: [{ label: 'Estimated total', value: '₱0.01' }]
  };
  const draft = await prepareOrderDraft(
    createDatabase(),
    checkout({ items: [mugItem] }),
    [mugFile]
  );

  assert.equal(draft.items[0].productName, 'Mug printing');
  assert.equal(draft.items[0].quantity, 3);
  assert.equal(draft.items[0].unitPriceCents, 20_000);
  assert.equal(draft.totalCents, 60_000);
  assert.equal(draft.items[0].options.mugType, 'Standard');

  await assert.rejects(
    prepareOrderDraft(
      createDatabase(),
      checkout({ items: [{ ...mugItem, options: { ...mugItem.options, quantity: '0' } }] }),
      [mugFile]
    ),
    /Quantity must be a whole number/
  );
});

test('checkout rejects unsupported services instead of accepting arbitrary cart data', async () => {
  await assert.rejects(
    prepareOrderDraft(createDatabase(), checkout({
      items: [{
        formId: 'unknownOrderForm',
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

test('merchandise checkout uses the catalog price and accepts no design file', async () => {
  const draft = await prepareOrderDraft(createDatabase(), checkout({
    items: [{
      formId: 'merchandiseOrderForm',
      options: { productName: 'Eraser Small', quantity: '3' },
      summary: [{ label: 'Price per item', value: '₱0.01' }]
    }]
  }), []);

  assert.equal(draft.items[0].productName, 'Eraser Small');
  assert.equal(draft.items[0].quantity, 3);
  assert.equal(draft.items[0].unitPriceCents, 500);
  assert.equal(draft.items[0].subtotalCents, 1500);
  assert.equal(draft.items[0].file, null);
  assert.equal(draft.items[0].summary[1].value, '₱5.00');
  assert.equal(draft.totalCents, 1500);

  await assert.rejects(
    prepareOrderDraft(createDatabase(), checkout({
      items: [{
        formId: 'merchandiseOrderForm',
        options: { productName: 'Unknown item', quantity: '1' },
        summary: []
      }]
    }), []),
    /not currently supported/
  );
});

test('mixed merchandise and print checkout associates design files only with print items', async () => {
  const draft = await prepareOrderDraft(createDatabase(), checkout({
    items: [
      {
        formId: 'merchandiseOrderForm',
        options: { productName: 'Folder Long', quantity: '2' },
        summary: []
      },
      checkout().items[0]
    ]
  }), [pdfFile]);

  assert.equal(draft.items[0].productName, 'Folder Long');
  assert.equal(draft.items[0].file, null);
  assert.equal(draft.items[1].productName, 'Paper printing');
  assert.equal(draft.items[1].file, pdfFile);
  assert.equal(draft.totalCents, 4200);
});

test('new orders receive sequential PE order numbers inside their transaction', async () => {
  const sequence = { value: 0 };
  const orders = [];
  const payments = [];
  const orderFiles = [];
  const database = {
    collection(name) {
      if (name === 'OrderSequence') {
        return {
          async updateOne(filter, update, options) {
            assert.deepEqual(filter, { _id: 'main' });
            assert.deepEqual(update, { $inc: { value: 1 } });
            assert.ok(options.session);
            sequence.value += update.$inc.value;
          },
          async findOne(filter, options) {
            assert.deepEqual(filter, { _id: 'main' });
            assert.ok(options.session);
            return sequence;
          }
        };
      }
      return {
        async insertOne(document, options) {
          assert.ok(options.session);
          if (name === 'Orders') {
            orders.push(document);
          } else if (name === 'Payment') {
            payments.push(document);
          } else if (name === 'OrderFile') {
            orderFiles.push(document);
          }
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
  const draft = {
    customerName: 'Sample Customer',
    customerPhone: '09171234567',
    paymentMethod: 'GCash',
    totalCents: 500,
    items: [
      {
        itemType: 'Merchandise',
        printOptionId: null,
        merchandiseId: new ObjectId(),
        quantity: 1,
        unitPriceCents: 500,
        subtotalCents: 500,
        productName: 'Eraser Small',
        options: { merchandiseKind: 'Retail' },
        summary: [],
        file: null
      },
      {
        itemType: 'Printing',
        printOptionId: null,
        merchandiseId: null,
        quantity: 1,
        unitPriceCents: 500,
        subtotalCents: 500,
        productName: 'Paper printing',
        options: {},
        summary: [],
        file: pdfFile
      }
    ]
  };
  const uploadedAssets = [{
    secureUrl: 'https://example.test/design.pdf',
    publicId: 'printease/orders/test-upload/item-1',
    resourceType: 'raw'
  }];

  const firstOrder = await createPendingOrder({
    client,
    database,
    draft,
    uploadedAssets
  });
  const secondOrder = await createPendingOrder({
    client,
    database,
    draft,
    uploadedAssets
  });

  assert.equal(firstOrder.orderNumber, 'PE-01');
  assert.equal(secondOrder.orderNumber, 'PE-02');
  assert.match(firstOrder.trackingToken, /^[a-f0-9]{64}$/);
  assert.notEqual(firstOrder.trackingToken, secondOrder.trackingToken);
  assert.equal(
    orders[0].TrackingTokenHash,
    createHash('sha256').update(firstOrder.trackingToken).digest('hex')
  );
  assert.notEqual(orders[0].TrackingTokenHash, firstOrder.trackingToken);
  assert.deepEqual(orders.map(order => order.OrderNumber), ['PE-01', 'PE-02']);
  assert.equal(orderFiles.length, 2);
  assert.deepEqual(orderFiles.map(file => file.FileName), ['design.pdf', 'design.pdf']);
  assert.deepEqual(
    orders.map(order => [order.CustomerName, order.CustomerPhone, order.StaffID]),
    [
      ['Sample Customer', '09171234567', null],
      ['Sample Customer', '09171234567', null]
    ]
  );
  assert.equal(firstOrder.paymentMethod, 'GCash');
  assert.equal(firstOrder.paymentStatus, 'Unpaid');
  assert.deepEqual(
    payments.map(payment => [payment.PaymentMethod, payment.PaymentStatus]),
    [['GCash', 'Unpaid'], ['GCash', 'Unpaid']]
  );
});

test('tracking tokens return order status and a short item summary', async () => {
  const token = 'ab'.repeat(32);
  const lastUpdated = new Date('2026-12-07T04:00:00.000Z');
  const orderId = new ObjectId();
  let query;
  let itemQuery;
  const database = {
    collection(name) {
      if (name === 'OrderItem') {
        return {
          find(filter, options) {
            itemQuery = { filter, options };
            return {
              async toArray() {
                return [{ ProductName: 'Mug printing', Quantity: 10 }];
              }
            };
          }
        };
      }
      assert.equal(name, 'Orders');
      return {
        async findOne(filter, options) {
          query = { filter, options };
          return {
            _id: orderId,
            OrderNumber: 'PE-12',
            OrderStatus: 'Cancelled',
            OrderDate: new Date('2026-12-06T04:00:00.000Z'),
            RejectedAt: lastUpdated,
            CustomerName: 'Private Customer',
            CustomerPhone: '09171234567'
          };
        }
      };
    }
  };

  assert.deepEqual(await getOrderTrackingStatus(database, token), {
    orderNumber: 'PE-12',
    description: '10 mugs',
    status: 'Rejected',
    lastUpdated: lastUpdated.toISOString()
  });
  assert.deepEqual(query, {
    filter: { TrackingTokenHash: createHash('sha256').update(token).digest('hex') },
    options: {
      projection: {
        _id: 1,
        OrderNumber: 1,
        OrderStatus: 1,
        OrderDate: 1,
        AcceptedAt: 1,
        ProcessingAt: 1,
        ReadyForPickupAt: 1,
        CompletedAt: 1,
        RejectedAt: 1,
        CustomerCancelledAt: 1
      }
    }
  });
  assert.deepEqual(itemQuery, {
    filter: { OrderID: orderId },
    options: { projection: { ProductName: 1, Quantity: 1, Options: 1 } }
  });
  assert.equal(await getOrderTrackingStatus(database, 'invalid-token'), null);
});

test('customers can cancel pending or queued orders but not orders in production', async () => {
  const token = 'ab'.repeat(32);
  const tokenHash = createHash('sha256').update(token).digest('hex');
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

  for (const initialStatus of ['Pending', 'Queued']) {
    const orderId = new ObjectId();
    const state = {
      order: { _id: orderId, TrackingTokenHash: tokenHash, OrderStatus: initialStatus },
      queue: initialStatus === 'Queued' ? [{ OrderID: orderId }] : []
    };
    const database = {
      collection(name) {
        if (name === 'Orders') {
          return {
            async findOne(filter) {
              if (filter.TrackingTokenHash !== tokenHash) {
                return null;
              }
              if (filter.OrderStatus?.$in
                && !filter.OrderStatus.$in.includes(state.order.OrderStatus)) {
                return null;
              }
              return state.order;
            },
            async updateOne(filter, update) {
              if (!filter.OrderStatus.$in.includes(state.order.OrderStatus)) {
                return { modifiedCount: 0 };
              }
              Object.assign(state.order, update.$set);
              return { modifiedCount: 1 };
            }
          };
        }
        if (name === 'Queue') {
          return {
            async deleteOne(filter) {
              const index = state.queue.findIndex(entry => entry.OrderID.equals(filter.OrderID));
              if (index < 0) {
                return { deletedCount: 0 };
              }
              state.queue.splice(index, 1);
              return { deletedCount: 1 };
            }
          };
        }
        throw new Error(`Unexpected collection: ${name}`);
      }
    };

    assert.deepEqual(
      await cancelOrderWithTrackingToken({ client, database, token }),
      { status: 'Cancelled', lastUpdated: state.order.CustomerCancelledAt.toISOString() }
    );
    assert.equal(state.order.OrderStatus, 'Cancelled');
    assert.ok(state.order.CustomerCancelledAt instanceof Date);
    assert.equal(state.queue.length, 0);
    await assert.rejects(
      cancelOrderWithTrackingToken({ client, database, token }),
      error => error.statusCode === 409
    );
  }

  const processingOrder = {
    _id: new ObjectId(),
    TrackingTokenHash: tokenHash,
    OrderStatus: 'Processing'
  };
  const processingDatabase = {
    collection(name) {
      assert.equal(name, 'Orders');
      return {
        async findOne(filter) {
          return filter.OrderStatus?.$in ? null : processingOrder;
        },
        async updateOne() {
          throw new Error('Production orders must not be updated by customer cancellation.');
        }
      };
    }
  };
  await assert.rejects(
    cancelOrderWithTrackingToken({ client, database: processingDatabase, token }),
    error => error.statusCode === 409 && /production has started/.test(error.message)
  );
  assert.equal(processingOrder.OrderStatus, 'Processing');
  assert.equal(await cancelOrderWithTrackingToken({
    client,
    database: processingDatabase,
    token: 'invalid'
  }), null);
});

test('tracking status identifies customer cancellations separately from rejections', async () => {
  const token = 'cd'.repeat(32);
  const orderId = new ObjectId();
  const cancelledAt = new Date('2026-12-08T07:00:00.000Z');
  const database = {
    collection(name) {
      if (name === 'Orders') {
        return {
          async findOne() {
            return {
              _id: orderId,
              OrderNumber: 'PE-18',
              OrderStatus: 'Cancelled',
              OrderDate: new Date('2026-12-08T06:00:00.000Z'),
              CustomerCancelledAt: cancelledAt
            };
          }
        };
      }
      assert.equal(name, 'OrderItem');
      return {
        find() {
          return { async toArray() { return []; } };
        }
      };
    }
  };

  assert.deepEqual(await getOrderTrackingStatus(database, token), {
    orderNumber: 'PE-18',
    description: 'Print order',
    status: 'Cancelled',
    lastUpdated: cancelledAt.toISOString()
  });
});

test('saved tracking links can be checked together and only existing links are returned', async () => {
  const availableToken = 'ab'.repeat(32);
  const deletedToken = 'cd'.repeat(32);
  const availableHash = createHash('sha256').update(availableToken).digest('hex');
  let query;
  const database = {
    collection(name) {
      assert.equal(name, 'Orders');
      return {
        find(filter, options) {
          query = { filter, options };
          return {
            async toArray() {
              return [{ TrackingTokenHash: availableHash }];
            }
          };
        }
      };
    }
  };

  assert.deepEqual(
    await getAvailableOrderTrackingTokens(database, [availableToken, deletedToken]),
    [availableToken]
  );
  assert.deepEqual(query, {
    filter: {
      TrackingTokenHash: {
        $in: [
          availableHash,
          createHash('sha256').update(deletedToken).digest('hex')
        ]
      }
    },
    options: { projection: { _id: 1, TrackingTokenHash: 1 } }
  });
});

test('saved order summaries describe a few items without exposing order details', async () => {
  const token = 'ab'.repeat(32);
  const orderId = new ObjectId();
  const orderHash = createHash('sha256').update(token).digest('hex');
  const database = {
    collection(name) {
      if (name === 'Orders') {
        return {
          find() {
            return {
              async toArray() {
                return [{ _id: orderId, TrackingTokenHash: orderHash }];
              }
            };
          }
        };
      }
      assert.equal(name, 'OrderItem');
      return {
        find(filter, options) {
          assert.deepEqual(filter, { OrderID: { $in: [orderId] } });
          assert.deepEqual(options, {
            projection: { OrderID: 1, ProductName: 1, Quantity: 1, Options: 1 }
          });
          return {
            async toArray() {
              return [
                {
                  OrderID: orderId,
                  ProductName: 'Paper printing',
                  Quantity: 8,
                  Options: { pdfPageCount: 8, copies: '1' }
                },
                {
                  OrderID: orderId,
                  ProductName: 'Mug printing',
                  Quantity: 2,
                  Options: { quantity: '2' }
                }
              ];
            }
          };
        }
      };
    }
  };

  assert.deepEqual(await getOrderTrackingSummaries(database, [token]), [{
    trackingToken: token,
    description: '8-page document · 2 mugs'
  }]);
});

test('saved tracking summaries name picture, sticker, flyer, and brochure orders', async () => {
  const tokens = ['a1', 'b2', 'c3', 'd4'].map(prefix => prefix.repeat(32));
  const orders = tokens.map((token, index) => ({
    _id: new ObjectId(),
    TrackingTokenHash: createHash('sha256').update(token).digest('hex'),
    index
  }));
  const products = [
    { ProductName: 'Picture printing', Quantity: 1 },
    { ProductName: 'Sticker printing', Quantity: 3 },
    { ProductName: 'Flyer printing', Quantity: 2 },
    { ProductName: 'Brochure printing', Quantity: 2 }
  ];
  const database = {
    collection(name) {
      if (name === 'Orders') {
        return {
          find() {
            return { async toArray() { return orders; } };
          }
        };
      }
      assert.equal(name, 'OrderItem');
      return {
        find() {
          return {
            async toArray() {
              return products.map((product, index) => ({
                ...product,
                OrderID: orders[index]._id
              }));
            }
          };
        }
      };
    }
  };

  assert.deepEqual(await getOrderTrackingSummaries(database, tokens), [
    { trackingToken: tokens[0], description: '1 photo paper sheet' },
    { trackingToken: tokens[1], description: '3 sticker sheets' },
    { trackingToken: tokens[2], description: '2 custom flyers' },
    { trackingToken: tokens[3], description: '2 brochures' }
  ]);
});

test('accepting a pending order adds it to the queue exactly once', async () => {
  const orderId = new ObjectId();
  const adminId = new ObjectId();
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
    adminId,
    adminUsername: 'admin'
  });

  assert.equal(result.status, 'Queued');
  assert.equal(result.queuePosition, 5);
  assert.equal(state.order.OrderStatus, 'Queued');
  assert.ok(state.order.StaffID.equals(adminId));
  assert.equal(state.queue.length, 1);
  assert.equal(state.queue[0].QueueStatus, 'Waiting');

  await assert.rejects(
    acceptPendingOrder({ client, database, orderId, adminId, adminUsername: 'admin' }),
    error => error.statusCode === 409
  );
  assert.equal(state.queue.length, 1);
});

test('production status advances in order and updates the queue entry', async () => {
  const orderId = new ObjectId();
  const orderItems = [
    {
      Quantity: 4,
      Options: {
        paperType: 'plain',
        paperSize: 'A4 (8.27 x 11.69 in)'
      },
      ProductName: 'Paper printing'
    },
    {
      Quantity: 2,
      Options: {
        shirtType: 'Cotton dry',
        shirtSize: 'Medium'
      },
      ProductName: 'T-shirt printing'
    },
    {
      Quantity: 2,
      Options: {
        mugType: 'Standard'
      },
      ProductName: 'Mug printing'
    },
    {
      Quantity: 2,
      Options: {
        width: '2.25',
        height: '3'
      },
      ProductName: 'Custom tarpaulin'
    }
  ];
  const stockItems = [
    {
      _id: new ObjectId(),
      ItemName: 'Plain Paper - A4',
      ItemCategory: 'Paper',
      QuantityInStock: 10
    },
    {
      _id: new ObjectId(),
      ItemName: 'Blank T-Shirt - Cotton - Medium',
      ItemCategory: 'T-Shirt',
      QuantityInStock: 10
    },
    {
      _id: new ObjectId(),
      ItemName: 'Tarpaulin Material (sq ft)',
      ItemCategory: 'Tarpaulin',
      QuantityInStock: 20
    },
    {
      _id: new ObjectId(),
      ItemName: 'Blank Mug - Standard',
      ItemCategory: 'Mug',
      QuantityInStock: 10
    },
    ...inkStockItems()
  ];
  const state = {
    order: { _id: orderId, OrderStatus: 'Queued' },
    queue: { OrderID: orderId, QueueStatus: 'Waiting' }
  };
  const stockUpdates = [];
  const database = {
    collection(name) {
      if (name === 'Orders') {
        return {
          async findOne(filter) {
            return filter.OrderStatus
              ? state.order.OrderStatus === filter.OrderStatus ? state.order : null
              : state.order;
          },
          async updateOne(filter, update) {
            if (state.order.OrderStatus !== filter.OrderStatus) {
              return { matchedCount: 0, modifiedCount: 0 };
            }
            Object.assign(state.order, update.$set);
            return { matchedCount: 1, modifiedCount: 1 };
          }
        };
      }
      if (name === 'OrderItem') {
        return {
          find(filter) {
            assert.ok(filter.OrderID.equals(orderId));
            return { async toArray() { return orderItems; } };
          }
        };
      }
      if (name === 'InventoryItem') {
        return {
          find(filter) {
            return {
              async toArray() {
                return stockItems.filter(item => (
                  item.ItemName === filter.ItemName
                  && item.ItemCategory === filter.ItemCategory
                ));
              }
            };
          },
          async updateOne(filter, update) {
            const item = stockItems.find(candidate => candidate._id.equals(filter._id));
            const required = Number(filter.QuantityInStock.$gte.toString());
            if (!item || item.QuantityInStock < required) {
              return { matchedCount: 0 };
            }
            stockUpdates.push({ itemName: item.ItemName, amount: update.$inc.QuantityInStock });
            item.QuantityInStock += Number(update.$inc.QuantityInStock.toString());
            item.LastUpdated = update.$set.LastUpdated;
            return { matchedCount: 1 };
          }
        };
      }
      if (name === 'Queue') {
        return {
          async updateOne(filter, update) {
            if (!state.queue.OrderID.equals(filter.OrderID)) {
              return { matchedCount: 0, modifiedCount: 0 };
            }
            const changed = state.queue.QueueStatus !== update.$set.QueueStatus;
            Object.assign(state.queue, update.$set);
            return { matchedCount: 1, modifiedCount: Number(changed) };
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

  const stages = [
    { status: 'Processing', queue: 'Processing' },
    { status: 'Ready for Pickup', queue: 'Processing' },
    { status: 'Completed', queue: 'Completed' }
  ];
  for (const stage of stages) {
    const result = await advanceProductionOrder({
      client,
      database,
      orderId,
      nextStatus: stage.status,
      adminUsername: 'admin'
    });
    assert.equal(result.status, stage.status);
    assert.equal(state.order.OrderStatus, stage.status);
    assert.equal(state.queue.QueueStatus, stage.queue);
  }
  assert.ok(state.order.ProcessingAt instanceof Date);
  assert.equal(state.order.CompletedBy, 'admin');
  assert.deepEqual(
    stockItems.map(item => item.QuantityInStock),
    [6, 8, 6, 8, 0, 0, 0, 0]
  );
  const updatesByName = new Map(stockUpdates.map(update => [update.itemName, update.amount]));
  assert.equal(updatesByName.get('Plain Paper - A4'), -4);
  assert.equal(updatesByName.get('Blank T-Shirt - Cotton - Medium'), -2);
  assert.equal(updatesByName.get('Tarpaulin Material (sq ft)'), -14);
  assert.equal(updatesByName.get('Blank Mug - Standard'), -2);
  for (const color of ['Black', 'Cyan', 'Magenta', 'Yellow']) {
    assert.equal(updatesByName.get(`${color} Ink (mL)`), -10);
  }
  await assert.rejects(
    advanceProductionOrder({
      client,
      database,
      orderId,
      nextStatus: 'Processing',
      adminUsername: 'admin'
    }),
    error => error.statusCode === 409
  );
  assert.deepEqual(
    stockItems.map(item => item.QuantityInStock),
    [6, 8, 6, 8, 0, 0, 0, 0]
  );
});

test('production deducts sticker, photo, marketing, and linked retail inventory', async () => {
  const orderId = new ObjectId();
  const retailMerchandiseId = new ObjectId();
  const retailInventoryId = new ObjectId();
  const orderItems = [
    {
      ItemType: 'Printing',
      Quantity: 3,
      Options: { paperType: 'sticker', paperSize: 'A4' },
      ProductName: 'Sticker printing'
    },
    {
      ItemType: 'Printing',
      Quantity: 1,
      Options: { paperType: 'photo', paperSize: 'A4' },
      ProductName: 'Picture printing'
    },
    {
      ItemType: 'Merchandise',
      Quantity: 2,
      Options: {
        customPrintService: 'flyer',
        paperType: 'c2s',
        paperSize: 'A4',
        printSides: 'Front page only'
      },
      ProductName: 'Flyer printing'
    },
    {
      ItemType: 'Merchandise',
      Quantity: 2,
      Options: {
        customPrintService: 'brochure',
        paperType: 'c2s',
        paperSize: 'A4',
        printSides: 'Back to back'
      },
      ProductName: 'Brochure printing'
    },
    {
      ItemType: 'Merchandise',
      MerchandiseID: retailMerchandiseId,
      Quantity: 3,
      Options: { merchandiseKind: 'Retail' },
      ProductName: 'Mongol 2 Pencil'
    }
  ];
  const stockItems = [
    {
      _id: new ObjectId(),
      ItemName: 'Sticker Paper - A4',
      ItemCategory: 'Sticker Paper',
      QuantityInStock: 10
    },
    {
      _id: new ObjectId(),
      ItemName: 'Photopaper - A4',
      ItemCategory: 'Paper',
      QuantityInStock: 10
    },
    {
      _id: new ObjectId(),
      ItemName: 'C2S Paper - A4',
      ItemCategory: 'Paper',
      QuantityInStock: 10
    },
    {
      _id: retailInventoryId,
      ItemName: 'Mongol 2 Pencil',
      ItemCategory: 'Stationery',
      QuantityInStock: 100
    },
    ...inkStockItems({ Black: 20, Cyan: 20, Magenta: 20, Yellow: 20 })
  ];
  const state = {
    order: { _id: orderId, OrderStatus: 'Queued' },
    queue: { OrderID: orderId, QueueStatus: 'Waiting' }
  };
  const stockUpdates = [];
  const database = {
    collection(name) {
      if (name === 'Orders') {
        return {
          async findOne(filter) {
            return filter.OrderStatus
              ? state.order.OrderStatus === filter.OrderStatus ? state.order : null
              : state.order;
          },
          async updateOne(filter, update) {
            if (state.order.OrderStatus !== filter.OrderStatus) {
              return { matchedCount: 0, modifiedCount: 0 };
            }
            Object.assign(state.order, update.$set);
            return { matchedCount: 1, modifiedCount: 1 };
          }
        };
      }
      if (name === 'OrderItem') {
        return {
          find() {
            return { async toArray() { return orderItems; } };
          }
        };
      }
      if (name === 'Merchandise') {
        return {
          async findOne(filter) {
            assert.ok(filter._id.equals(retailMerchandiseId));
            return {
              ProductName: 'Mongol 2 Pencil',
              InventoryID: retailInventoryId
            };
          }
        };
      }
      if (name === 'InventoryItem') {
        return {
          async findOne(filter) {
            return stockItems.find(item => item._id.equals(filter._id)) || null;
          },
          find(filter) {
            return {
              async toArray() {
                return stockItems.filter(item => (
                  filter._id
                    ? item._id.equals(filter._id)
                    : item.ItemName === filter.ItemName
                      && item.ItemCategory === filter.ItemCategory
                ));
              }
            };
          },
          async updateOne(filter, update) {
            const item = stockItems.find(candidate => candidate._id.equals(filter._id));
            const required = Number(filter.QuantityInStock.$gte.toString());
            if (!item || item.QuantityInStock < required) {
              return { matchedCount: 0 };
            }
            stockUpdates.push({ itemName: item.ItemName, amount: update.$inc.QuantityInStock });
            item.QuantityInStock += Number(update.$inc.QuantityInStock.toString());
            return { matchedCount: 1 };
          }
        };
      }
      if (name === 'Queue') {
        return {
          async updateOne() {
            return { matchedCount: 1, modifiedCount: 1 };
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

  await advanceProductionOrder({
    client,
    database,
    orderId,
    nextStatus: 'Processing',
    adminUsername: 'admin'
  });

  const updatesByName = new Map(stockUpdates.map(update => [update.itemName, update.amount]));
  assert.equal(updatesByName.get('Sticker Paper - A4'), -3);
  assert.equal(updatesByName.get('Photopaper - A4'), -1);
  assert.equal(updatesByName.get('C2S Paper - A4'), -4);
  assert.equal(updatesByName.get('Mongol 2 Pencil'), -3);
  for (const color of ['Black', 'Cyan', 'Magenta', 'Yellow']) {
    assert.equal(updatesByName.get(`${color} Ink (mL)`), -10);
  }
});

test('production cannot start when required stock is missing or insufficient', async () => {
  for (const { stockItems, expectedMessage, orderItems = [{
    Quantity: 2,
    Options: {
      paperType: 'plain',
      paperSize: 'A4'
    },
    ProductName: 'Paper printing'
  }] } of [
    {
      stockItems: [{
        _id: new ObjectId(),
        ItemName: 'Plain Paper - A4',
        ItemCategory: 'Paper',
        QuantityInStock: 1
      }, ...inkStockItems()],
      expectedMessage: /Not enough sheets/
    },
    {
      stockItems: [{
        _id: new ObjectId(),
        ItemName: 'Plain Paper - A4',
        ItemCategory: 'Paper',
        QuantityInStock: 10
      }],
      expectedMessage: /Required inventory item "Black Ink \(mL\)" is missing/
    },
    {
      stockItems: [{
        _id: new ObjectId(),
        ItemName: 'Plain Paper - A4',
        ItemCategory: 'Paper',
        QuantityInStock: 10
      }, ...inkStockItems({ Cyan: 1 })],
      expectedMessage: /Not enough mL for "Cyan Ink \(mL\)"/
    },
    {
      stockItems: [{
        _id: new ObjectId(),
        ItemName: 'Blank Mug - Standard',
        ItemCategory: 'Mug',
        QuantityInStock: 1
      }, ...inkStockItems()],
      orderItems: [{
        Quantity: 2,
        Options: { mugType: 'Standard' },
        ProductName: 'Mug printing'
      }],
      expectedMessage: /Not enough pieces for "Blank Mug - Standard"/
    }
  ]) {
    const orderId = new ObjectId();
    const state = {
      order: { _id: orderId, OrderStatus: 'Queued' },
      queue: { OrderID: orderId, QueueStatus: 'Waiting' }
    };
    let orderUpdateCount = 0;
    let inventoryUpdateCount = 0;
    const database = {
      collection(name) {
        if (name === 'Orders') {
          return {
            async findOne(filter) {
              return filter.OrderStatus
                ? state.order.OrderStatus === filter.OrderStatus ? state.order : null
                : state.order;
            },
            async updateOne() {
              orderUpdateCount += 1;
              return { matchedCount: 1, modifiedCount: 1 };
            }
          };
        }
        if (name === 'OrderItem') {
          return {
            find() {
              return {
                async toArray() {
                  return orderItems;
                }
              };
            }
          };
        }
        if (name === 'InventoryItem') {
          return {
            find(filter) {
              return {
                async toArray() {
                  return stockItems.filter(item => (
                    item.ItemName === filter.ItemName
                    && item.ItemCategory === filter.ItemCategory
                  ));
                }
              };
            },
            async updateOne() {
              inventoryUpdateCount += 1;
              return { matchedCount: 1 };
            }
          };
        }
        if (name === 'Queue') {
          return {
            async updateOne() {
              return { matchedCount: 1, modifiedCount: 1 };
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

    await assert.rejects(
      advanceProductionOrder({
        client,
        database,
        orderId,
        nextStatus: 'Processing',
        adminUsername: 'admin'
      }),
      error => error.statusCode === 409 && expectedMessage.test(error.message)
    );
    assert.equal(state.order.OrderStatus, 'Queued');
    assert.equal(orderUpdateCount, 0);
    assert.equal(inventoryUpdateCount, 0);
  }
});

test('production queue includes queued, processing, and ready-for-pickup orders', async () => {
  let query;
  const database = {
    collection(name) {
      if (name !== 'Orders') {
        throw new Error(`Unexpected collection: ${name}`);
      }
      return {
        find(filter) {
          query = filter;
          return {
            sort() { return this; },
            limit() { return this; },
            async toArray() { return []; }
          };
        }
      };
    }
  };

  assert.deepEqual(await listAdminOrders(database, 'Queued'), []);
  assert.deepEqual(query, {
    OrderStatus: { $in: ['Queued', 'Processing', 'Ready for Pickup'] }
  });
});

test('admin separates customer-cancelled orders from staff rejections', async () => {
  const filters = [];
  const database = {
    collection(name) {
      assert.equal(name, 'Orders');
      return {
        find(filter) {
          filters.push(filter);
          const cursor = {
            sort() { return cursor; },
            limit() { return cursor; },
            async toArray() { return []; }
          };
          return cursor;
        }
      };
    }
  };

  assert.deepEqual(await listAdminOrders(database, 'Cancelled'), []);
  assert.deepEqual(await listAdminOrders(database, 'Rejected'), []);
  assert.deepEqual(filters, [
    { OrderStatus: 'Cancelled', CustomerCancelledAt: { $exists: true } },
    { OrderStatus: 'Cancelled', RejectedAt: { $exists: true } }
  ]);
});

test('admin order lists route PDF files through the protected download endpoint', async () => {
  const orderId = new ObjectId();
  const userId = new ObjectId();
  const orderItemId = new ObjectId();
  const collections = {
    Orders: [{
      _id: orderId,
      UserID: userId,
      OrderNumber: 'PE-01',
      OrderStatus: 'Pending',
      OrderDate: new Date('2026-12-07T08:00:00.000Z'),
      TotalAmount: Decimal128.fromString('200.00')
    }],
    User: [],
    OrderItem: [{
      _id: orderItemId,
      OrderID: orderId,
      ItemType: 'Merchandise',
      Quantity: 1,
      Subtotal: Decimal128.fromString('200.00'),
      ProductName: 'Mug printing',
      Options: {},
      Summary: []
    }],
    Payment: [],
    Queue: [],
    OrderFile: [{
      OrderItemID: orderItemId,
      FileName: 'design.pdf',
      FileType: 'application/pdf',
      StorageReference: 'https://res.cloudinary.com/example/raw/upload/item-1.pdf'
    }]
  };
  const database = {
    collection(name) {
      return {
        find() {
          const cursor = {
            sort() { return cursor; },
            limit() { return cursor; },
            async toArray() { return collections[name]; }
          };
          return cursor;
        }
      };
    }
  };

  const orders = await listAdminOrders(database, 'Pending');

  assert.equal(
    orders[0].items[0].file.url,
    `/api/admin/orders/${orderId.toHexString()}/files/${orderItemId.toHexString()}`
  );
  assert.equal(orders[0].items[0].file.type, 'application/pdf');
  assert.equal(orders[0].items[0].file.url.includes('cloudinary.com'), false);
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
      FileType: 'application/pdf',
      CloudinaryDeliveryType: 'authenticated'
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
    resourceType: 'raw',
    deliveryType: 'authenticated'
  }]);
  assert.equal(state.order, null);
  assert.equal(state.items.length, 0);
  assert.equal(state.files.length, 0);
  assert.equal(state.payments.length, 0);
  assert.equal(state.queue.length, 0);
  assert.equal(state.user, null);
});
