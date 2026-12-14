import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { OrderError } from './order-errors.js';

const inkColorStockNames = ['Black', 'Cyan', 'Magenta', 'Yellow'];
const inkUsagePerColorPerPrintedUnitMl = 1;
const paperStockNames = {
  plain: 'Plain Paper',
  photo: 'Photopaper',
  vellum: 'Vellum Paper',
  c2s: 'C2S Paper',
  sticker: 'Sticker Paper'
};
const shirtStockNames = {
  'Cotton dry': 'Cotton',
  'Active dry': 'Active Dry'
};
const validShirtSizes = new Set(['Small', 'Medium', 'Large']);

const formatStockQuantity = value => String(value);

const summarizeOrderItem = item => {
  const quantity = item.Quantity;
  if (!Number.isSafeInteger(quantity) || quantity < 1) {
    return 'Print order';
  }

  if (item.ProductName === 'Paper printing') {
    const pageCount = Number(item.Options?.pdfPageCount);
    const copies = Number(item.Options?.copies);
    if (Number.isSafeInteger(pageCount) && pageCount > 0) {
      const copyCount = Number.isSafeInteger(copies) && copies > 1
        ? ` · ${copies} copies`
        : '';
      return `${pageCount}-page document${copyCount}`;
    }
    return `${quantity} printed pages`;
  }
  if (item.ProductName === 'Picture printing') {
    return '1 photo paper sheet';
  }
  if (item.ProductName === 'Sticker printing') {
    return `${quantity} sticker ${quantity === 1 ? 'sheet' : 'sheets'}`;
  }
  if (item.ProductName === 'Flyer printing') {
    return `${quantity} custom ${quantity === 1 ? 'flyer' : 'flyers'}`;
  }
  if (item.ProductName === 'Brochure printing') {
    return `${quantity} ${quantity === 1 ? 'brochure' : 'brochures'}`;
  }
  if (item.ProductName === 'Mug printing') {
    return `${quantity} ${quantity === 1 ? 'mug' : 'mugs'}`;
  }
  if (item.ProductName === 'T-shirt printing') {
    return `${quantity} ${quantity === 1 ? 'T-shirt' : 'T-shirts'}`;
  }
  if (item.ProductName === 'Custom tarpaulin') {
    return `${quantity} ${quantity === 1 ? 'tarpaulin' : 'tarpaulins'}`;
  }
  if (item.Options?.merchandiseKind === 'Retail') {
    return `${quantity} × ${item.ProductName}`;
  }
  return 'Print order';
};

const summarizeOrderItems = items => {
  if (!items.length) {
    return 'Print order';
  }
  const descriptions = items.slice(0, 2).map(summarizeOrderItem);
  if (items.length > descriptions.length) {
    descriptions.push(`+${items.length - descriptions.length} more`);
  }
  return descriptions.join(' · ');
};

const findOrdersForTrackingTokens = async (database, tokens) => {
  if (
    !Array.isArray(tokens)
    || tokens.length > 1000
    || !tokens.every(token => typeof token === 'string' && /^[a-f0-9]{64}$/.test(token))
  ) {
    throw new OrderError('Saved order tracking details are invalid.', 400);
  }
  if (!tokens.length) {
    return { hashesByToken: new Map(), orders: [] };
  }

  const hashesByToken = new Map(
    tokens.map(token => [token, createHash('sha256').update(token).digest('hex')])
  );
  const orders = await database.collection('Orders').find(
    { TrackingTokenHash: { $in: [...hashesByToken.values()] } },
    { projection: { _id: 1, TrackingTokenHash: 1 } }
  ).toArray();
  return { hashesByToken, orders };
};

const roundUpStockArea = value => (
  Math.ceil(value - Number.EPSILON * Math.max(1, value))
);

const toStockNumber = (value, itemName) => {
  const number = typeof value === 'number' ? value : Number(value?.toString());
  if (!Number.isFinite(number) || number < 0 || number > Number.MAX_SAFE_INTEGER) {
    throw new OrderError(`The stock count for "${itemName}" is invalid.`, 500);
  }
  return number;
};

const addInventoryRequirement = (
  requirements,
  itemName,
  itemCategory,
  unit,
  quantity,
  inventoryItemId = null
) => {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new OrderError(`The required stock for "${itemName}" is invalid.`, 409);
  }
  const existing = requirements.get(itemName);
  if (existing && existing.itemCategory !== itemCategory) {
    throw new OrderError(`The inventory mapping for "${itemName}" is ambiguous.`, 409);
  }
  if (existing?.inventoryItemId && inventoryItemId
    && !existing.inventoryItemId.equals(inventoryItemId)) {
    throw new OrderError(`The inventory mapping for "${itemName}" is ambiguous.`, 409);
  }
  const combinedQuantity = (existing?.quantity || 0) + quantity;
  if (!Number.isSafeInteger(combinedQuantity)) {
    throw new OrderError(`The required stock for "${itemName}" is invalid.`, 409);
  }
  requirements.set(itemName, {
    itemName,
    itemCategory,
    unit,
    quantity: combinedQuantity,
    inventoryItemId: inventoryItemId || existing?.inventoryItemId || null
  });
};

const addInkRequirements = (requirements, quantity) => {
  for (const color of inkColorStockNames) {
    addInventoryRequirement(
      requirements,
      `${color} Ink (mL)`,
      'Ink',
      'mL',
      quantity * inkUsagePerColorPerPrintedUnitMl
    );
  }
};

const getInventoryRequirements = async (database, orderItems, session) => {
  const requirements = new Map();
  for (const item of orderItems) {
    const quantity = item.Quantity;
    if (!Number.isSafeInteger(quantity) || quantity < 1) {
      throw new OrderError('An order item has an invalid quantity; production cannot start.', 409);
    }

    const options = item.Options || {};
    if (options.customPrintService !== undefined) {
      if (!['flyer', 'brochure'].includes(options.customPrintService)
        || options.paperType !== 'c2s'
        || options.paperSize !== 'A4'
        || !['Front page only', 'Back to back'].includes(options.printSides)) {
        throw new OrderError('The paper stock required for this order could not be determined.', 409);
      }
      const printedSides = options.printSides === 'Back to back' ? 2 : 1;
      addInventoryRequirement(requirements, 'C2S Paper - A4', 'Paper', 'sheets', quantity);
      addInkRequirements(requirements, quantity * printedSides);
      continue;
    }

    if (item.ItemType === 'Merchandise' && options.merchandiseKind === 'Retail') {
      if (!item.MerchandiseID) {
        throw new OrderError(
          `Retail item "${item.ProductName || 'this item'}" is not linked to its merchandise record.`,
          409
        );
      }
      const product = await database.collection('Merchandise').findOne(
        { _id: item.MerchandiseID },
        { session, projection: { ProductName: 1, InventoryID: 1 } }
      );
      if (!product?.InventoryID) {
        throw new OrderError(
          `Retail item "${item.ProductName || 'this item'}" is not linked to an inventory record.`,
          409
        );
      }
      const inventoryItem = await database.collection('InventoryItem').findOne(
        { _id: product.InventoryID },
        { session, projection: { ItemName: 1, ItemCategory: 1 } }
      );
      if (!inventoryItem) {
        throw new OrderError(
          `The inventory record linked to "${product.ProductName}" no longer exists.`,
          409
        );
      }
      addInventoryRequirement(
        requirements,
        inventoryItem.ItemName,
        inventoryItem.ItemCategory,
        'pieces',
        quantity,
        inventoryItem._id
      );
      continue;
    }
    if (typeof options.paperType === 'string') {
      const paperStockName = paperStockNames[options.paperType];
      const paperSize = typeof options.paperSize === 'string'
        ? options.paperSize.match(/^(Short|Long|A4|A3)\b/)?.[1]
        : null;
      if (!paperStockName || !paperSize) {
        throw new OrderError('The paper stock required for this order could not be determined.', 409);
      }
      addInventoryRequirement(
        requirements,
        `${paperStockName} - ${paperSize}`,
        options.paperType === 'sticker' ? 'Sticker Paper' : 'Paper',
        'sheets',
        quantity
      );
      addInkRequirements(requirements, quantity);
      continue;
    }

    if (typeof options.shirtType === 'string') {
      const shirtType = shirtStockNames[options.shirtType];
      const shirtSize = options.shirtSize;
      if (!shirtType || !validShirtSizes.has(shirtSize)) {
        throw new OrderError('The shirt stock required for this order could not be determined.', 409);
      }
      addInventoryRequirement(
        requirements,
        `Blank T-Shirt - ${shirtType} - ${shirtSize}`,
        'T-Shirt',
        'pieces',
        quantity
      );
      addInkRequirements(requirements, quantity);
      continue;
    }

    if (options.mugType !== undefined) {
      if (options.mugType !== 'Standard') {
        throw new OrderError('The mug stock required for this order could not be determined.', 409);
      }
      addInventoryRequirement(
        requirements,
        'Blank Mug - Standard',
        'Mug',
        'pieces',
        quantity
      );
      addInkRequirements(requirements, quantity);
      continue;
    }

    if (options.width !== undefined || options.height !== undefined) {
      const width = Number(options.width);
      const height = Number(options.height);
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
        throw new OrderError('The tarp material required for this order could not be determined.', 409);
      }
      addInventoryRequirement(
        requirements,
        'Tarpaulin Material (sq ft)',
        'Tarpaulin',
        'sq ft',
        roundUpStockArea(width * height * quantity)
      );
      addInkRequirements(requirements, quantity);
      continue;
    }

    throw new OrderError(
      `The stock required for "${item.ProductName || 'this order item'}" could not be determined.`,
      409
    );
  }
  return [...requirements.values()];
};

const deductOrderInventory = async (database, orderId, session) => {
  const orderItems = await database.collection('OrderItem')
    .find(
      { OrderID: orderId },
      {
        session,
        projection: {
          ItemType: 1,
          MerchandiseID: 1,
          Quantity: 1,
          Options: 1,
          ProductName: 1
        }
      }
    )
    .toArray();
  if (!orderItems.length) {
    throw new OrderError('This order has no items to deduct from inventory.', 409);
  }

  const inventory = database.collection('InventoryItem');
  const deductions = [];
  for (const requirement of await getInventoryRequirements(database, orderItems, session)) {
    const matches = await inventory.find(
      requirement.inventoryItemId
        ? { _id: requirement.inventoryItemId }
        : {
          ItemName: requirement.itemName,
          ItemCategory: requirement.itemCategory
        },
      { session, projection: { ItemName: 1, QuantityInStock: 1 } }
    ).toArray();
    if (!matches.length) {
      throw new OrderError(
        `Required inventory item "${requirement.itemName}" is missing. Add it before starting production.`,
        409
      );
    }
    if (matches.length > 1) {
      throw new OrderError(
        `More than one inventory record matches "${requirement.itemName}". Resolve the duplicate before starting production.`,
        409
      );
    }

    const item = matches[0];
    const available = toStockNumber(item.QuantityInStock, requirement.itemName);
    if (available < requirement.quantity) {
      throw new OrderError(
        `Not enough ${requirement.unit} for "${requirement.itemName}": need ${formatStockQuantity(requirement.quantity)}, have ${formatStockQuantity(available)}.`,
        409
      );
    }
    deductions.push({ item, requirement });
  }

  for (const { item, requirement } of deductions) {
    const result = await inventory.updateOne(
      {
        _id: item._id,
        QuantityInStock: { $gte: requirement.quantity }
      },
      {
        $inc: { QuantityInStock: -requirement.quantity },
        $set: { LastUpdated: new Date() }
      },
      { session }
    );
    if (result.matchedCount !== 1) {
      throw new OrderError('Inventory changed while production was starting. Refresh and try again.', 409);
    }
  }
};

export const getOrderTrackingStatus = async (database, token) => {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
    return null;
  }

  const trackingTokenHash = createHash('sha256').update(token).digest('hex');
  const order = await database.collection('Orders').findOne(
    { TrackingTokenHash: trackingTokenHash },
    {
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
  );
  if (!order) {
    return null;
  }

  const lastUpdated = order.CustomerCancelledAt
    || order.RejectedAt
    || order.CompletedAt
    || order.ReadyForPickupAt
    || order.ProcessingAt
    || order.AcceptedAt
    || order.OrderDate;
  if (!(lastUpdated instanceof Date) || Number.isNaN(lastUpdated.getTime())) {
    throw new OrderError('Order tracking data is invalid.', 500);
  }

  const items = await database.collection('OrderItem').find(
    { OrderID: order._id },
    { projection: { ProductName: 1, Quantity: 1, Options: 1 } }
  ).toArray();

  return {
    orderNumber: order.OrderNumber,
    description: summarizeOrderItems(items),
    status: order.CustomerCancelledAt
      ? 'Cancelled'
      : order.RejectedAt || order.OrderStatus === 'Cancelled'
        ? 'Rejected'
        : order.OrderStatus,
    lastUpdated: lastUpdated.toISOString()
  };
};

export const cancelOrderWithTrackingToken = async ({ client, database, token }) => {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
    return null;
  }

  const trackingTokenHash = createHash('sha256').update(token).digest('hex');
  const session = client.startSession();
  let cancelledAt;
  try {
    await session.withTransaction(async () => {
      const orderFilter = {
        TrackingTokenHash: trackingTokenHash,
        OrderStatus: { $in: ['Pending', 'Queued'] }
      };
      const order = await database.collection('Orders').findOne(orderFilter, { session });
      if (!order) {
        const exists = await database.collection('Orders').findOne(
          { TrackingTokenHash: trackingTokenHash },
          { session }
        );
        if (!exists) {
          return;
        }
        throw new OrderError(
          'This order can no longer be cancelled because production has started or it is already closed.',
          409
        );
      }

      const wasQueued = order.OrderStatus === 'Queued';
      cancelledAt = new Date();
      const update = await database.collection('Orders').updateOne(
        orderFilter,
        {
          $set: {
            OrderStatus: 'Cancelled',
            CustomerCancelledAt: cancelledAt
          }
        },
        { session }
      );
      if (update.modifiedCount !== 1) {
        throw new OrderError('This order has already changed. Refresh its status and try again.', 409);
      }

      if (wasQueued) {
        const queueRemoval = await database.collection('Queue').deleteOne(
          { OrderID: order._id },
          { session }
        );
        if (queueRemoval.deletedCount !== 1) {
          throw new OrderError('The production queue entry is missing. Please contact the print shop.', 409);
        }
      }
    });
  } finally {
    await session.endSession();
  }

  return cancelledAt
    ? { status: 'Cancelled', lastUpdated: cancelledAt.toISOString() }
    : null;
};

export const getAvailableOrderTrackingTokens = async (database, tokens) => {
  const { hashesByToken, orders } = await findOrdersForTrackingTokens(database, tokens);
  const availableHashes = new Set(orders.map(order => order.TrackingTokenHash));
  return tokens.filter(token => availableHashes.has(hashesByToken.get(token)));
};

export const getOrderTrackingSummaries = async (database, tokens) => {
  const { hashesByToken, orders } = await findOrdersForTrackingTokens(database, tokens);
  const orderIds = orders.map(order => order._id);
  const items = orderIds.length
    ? await database.collection('OrderItem').find(
      { OrderID: { $in: orderIds } },
      { projection: { OrderID: 1, ProductName: 1, Quantity: 1, Options: 1 } }
    ).toArray()
    : [];
  const itemsByOrderId = new Map();
  items.forEach(item => {
    const key = item.OrderID.toHexString();
    const orderItems = itemsByOrderId.get(key) || [];
    orderItems.push(item);
    itemsByOrderId.set(key, orderItems);
  });
  const ordersByHash = new Map(orders.map(order => [
    order.TrackingTokenHash,
    order
  ]));

  return tokens.flatMap(token => {
    const order = ordersByHash.get(hashesByToken.get(token));
    if (!order) {
      return [];
    }
    return [{
      trackingToken: token,
      description: summarizeOrderItems(itemsByOrderId.get(order._id.toHexString()) || [])
    }];
  });
};

export const listAdminOrders = async (database, status) => {
  let orderFilter;
  if (status === 'Cancelled') {
    orderFilter = { OrderStatus: 'Cancelled', CustomerCancelledAt: { $exists: true } };
  } else if (status === 'Rejected') {
    orderFilter = { OrderStatus: 'Cancelled', RejectedAt: { $exists: true } };
  } else if (status === 'Queued') {
    orderFilter = { OrderStatus: { $in: ['Queued', 'Processing', 'Ready for Pickup'] } };
  } else {
    orderFilter = { OrderStatus: status };
  }
  const orders = await database.collection('Orders')
    .find(orderFilter)
    .sort({ OrderDate: 1 })
    .limit(100)
    .toArray();
  if (!orders.length) {
    return [];
  }

  const orderIds = orders.map(order => order._id);
  const userIds = [...new Set(orders.map(order => order.UserID.toHexString()))]
    .map(id => new ObjectId(id));
  const [users, items, payments, queueEntries] = await Promise.all([
    database.collection('User')
      .find({ _id: { $in: userIds } }, { projection: { FullName: 1, PhoneNumber: 1 } })
      .toArray(),
    database.collection('OrderItem').find({ OrderID: { $in: orderIds } }).toArray(),
    database.collection('Payment').find({ OrderID: { $in: orderIds } }).toArray(),
    database.collection('Queue').find({ OrderID: { $in: orderIds } }).toArray()
  ]);
  const itemIds = items.map(item => item._id);
  const files = itemIds.length
    ? await database.collection('OrderFile').find({ OrderItemID: { $in: itemIds } }).toArray()
    : [];
  const usersById = new Map(users.map(user => [user._id.toHexString(), user]));
  const itemsByOrderId = new Map();
  const filesByItemId = new Map(files.map(file => [file.OrderItemID.toHexString(), file]));
  const paymentsByOrderId = new Map(payments.map(payment => [payment.OrderID.toHexString(), payment]));
  const queueByOrderId = new Map(queueEntries.map(entry => [entry.OrderID.toHexString(), entry]));

  items.forEach(item => {
    const key = item.OrderID.toHexString();
    const file = filesByItemId.get(item._id.toHexString());
    const list = itemsByOrderId.get(key) || [];
    list.push({
      productName: item.ProductName || item.ItemType,
      quantity: item.Quantity,
      subtotal: item.Subtotal.toString(),
      options: item.Options || {},
      summary: item.Summary || [],
      file: file
        ? {
          name: file.FileName,
          type: file.FileType,
          url: file.FileType === 'application/pdf'
            ? `/api/admin/orders/${key}/files/${item._id.toHexString()}`
            : file.StorageReference
        }
        : null
    });
    itemsByOrderId.set(key, list);
  });

  const result = orders.map(order => {
    const orderKey = order._id.toHexString();
    const customer = usersById.get(order.UserID.toHexString());
    const payment = paymentsByOrderId.get(orderKey);
    const queueEntry = queueByOrderId.get(orderKey);
    return {
      id: orderKey,
      orderNumber: order.OrderNumber,
      status: order.CustomerCancelledAt
        ? 'Cancelled'
        : order.RejectedAt
          ? 'Rejected'
          : order.OrderStatus,
      date: order.OrderDate.toISOString(),
      customerName: order.CustomerName || customer?.FullName || 'Guest customer',
      customerPhone: order.CustomerPhone || customer?.PhoneNumber || 'Not provided',
      fulfillmentMethod: order.FulfillmentMethod || 'Pickup',
      totalAmount: order.TotalAmount.toString(),
      paymentMethod: payment?.PaymentMethod || 'GCash',
      paymentStatus: payment?.PaymentStatus || 'Unpaid',
      queuePosition: queueEntry?.QueuePosition || null,
      items: itemsByOrderId.get(orderKey) || []
    };
  });
  if (status === 'Queued') {
    result.sort((first, second) => first.queuePosition - second.queuePosition);
  }
  return result;
};

export const acceptPendingOrder = async ({ client, database, orderId, adminId, adminUsername }) => {
  const session = client.startSession();
  let queuePosition;
  try {
    await session.withTransaction(async () => {
      const order = await database.collection('Orders').findOne({
        _id: orderId,
        OrderStatus: 'Pending'
      }, { session });
      if (!order) {
        const exists = await database.collection('Orders').findOne({ _id: orderId }, { session });
        throw new OrderError(
          exists ? 'This order is no longer awaiting review.' : 'Order not found.',
          exists ? 409 : 404
        );
      }

      const sequenceCollection = database.collection('QueueSequence');
      await sequenceCollection.updateOne(
        { _id: 'main' },
        { $inc: { value: 1 } },
        { session }
      );
      const sequence = await sequenceCollection.findOne({ _id: 'main' }, { session });
      queuePosition = sequence.value;

      const acceptedAt = new Date();
      const update = await database.collection('Orders').updateOne(
        { _id: orderId, OrderStatus: 'Pending' },
        {
          $set: {
            OrderStatus: 'Queued',
            StaffID: adminId,
            AcceptedAt: acceptedAt,
            AcceptedBy: adminUsername
          }
        },
        { session }
      );
      if (update.modifiedCount !== 1) {
        throw new OrderError('This order is no longer awaiting review.', 409);
      }
      await database.collection('Queue').insertOne({
        OrderID: orderId,
        QueuePosition: queuePosition,
        DateAdded: acceptedAt,
        QueueStatus: 'Waiting'
      }, { session });
    });
  } finally {
    await session.endSession();
  }

  return { status: 'Queued', queuePosition };
};

export const advanceProductionOrder = async ({
  client,
  database,
  orderId,
  nextStatus,
  adminUsername
}) => {
  const transitions = {
    Processing: {
      currentStatus: 'Queued',
      queueStatus: 'Processing',
      timestampField: 'ProcessingAt',
      actorField: 'ProcessingBy'
    },
    'Ready for Pickup': {
      currentStatus: 'Processing',
      queueStatus: 'Processing',
      timestampField: 'ReadyForPickupAt',
      actorField: 'ReadyForPickupBy'
    },
    Completed: {
      currentStatus: 'Ready for Pickup',
      queueStatus: 'Completed',
      timestampField: 'CompletedAt',
      actorField: 'CompletedBy'
    }
  };
  const transition = transitions[nextStatus];
  if (!transition) {
    throw new OrderError('Choose a valid next production status.');
  }

  const session = client.startSession();
  try {
    await session.withTransaction(async () => {
      const order = await database.collection('Orders').findOne({
        _id: orderId,
        OrderStatus: transition.currentStatus
      }, { session });
      if (!order) {
        const exists = await database.collection('Orders').findOne({ _id: orderId }, { session });
        throw new OrderError(
          exists ? `This order cannot move to ${nextStatus} from its current status.` : 'Order not found.',
          exists ? 409 : 404
        );
      }

      if (nextStatus === 'Processing') {
        await deductOrderInventory(database, orderId, session);
      }

      const updatedAt = new Date();
      const update = await database.collection('Orders').updateOne(
        { _id: orderId, OrderStatus: transition.currentStatus },
        {
          $set: {
            OrderStatus: nextStatus,
            [transition.timestampField]: updatedAt,
            [transition.actorField]: adminUsername
          }
        },
        { session }
      );
      if (update.modifiedCount !== 1) {
        throw new OrderError('This order has already changed. Refresh the production queue.', 409);
      }

      const queueUpdate = await database.collection('Queue').updateOne(
        { OrderID: orderId },
        { $set: { QueueStatus: transition.queueStatus } },
        { session }
      );
      if (queueUpdate.matchedCount !== 1) {
        throw new OrderError('The production queue entry is missing for this order.', 409);
      }
    });
  } finally {
    await session.endSession();
  }

  return { status: nextStatus };
};

export const rejectPendingOrder = async ({ client, database, orderId, adminUsername }) => {
  const session = client.startSession();
  try {
    await session.withTransaction(async () => {
      const order = await database.collection('Orders').findOne({
        _id: orderId,
        OrderStatus: 'Pending'
      }, { session });
      if (!order) {
        const exists = await database.collection('Orders').findOne({ _id: orderId }, { session });
        throw new OrderError(
          exists ? 'This order is no longer awaiting review.' : 'Order not found.',
          exists ? 409 : 404
        );
      }

      const update = await database.collection('Orders').updateOne(
        { _id: orderId, OrderStatus: 'Pending' },
        {
          $set: {
            OrderStatus: 'Cancelled',
            RejectedAt: new Date(),
            RejectedBy: adminUsername
          }
        },
        { session }
      );
      if (update.modifiedCount !== 1) {
        throw new OrderError('This order is no longer awaiting review.', 409);
      }
    });
  } finally {
    await session.endSession();
  }

  return { status: 'Rejected' };
};

export const deleteOrder = async ({ client, database, orderId }) => {
  const session = client.startSession();
  let assets = [];
  try {
    await session.withTransaction(async () => {
      const order = await database.collection('Orders').findOne({ _id: orderId }, { session });
      if (!order) {
        throw new OrderError('Order not found.', 404);
      }

      const orderItems = await database.collection('OrderItem')
        .find({ OrderID: orderId }, { session, projection: { _id: 1 } })
        .toArray();
      const itemIds = orderItems.map(item => item._id);
      const files = itemIds.length
        ? await database.collection('OrderFile')
          .find({ OrderItemID: { $in: itemIds } }, { session })
          .toArray()
        : [];
      assets = files.filter(file => file.CloudinaryPublicId).map(file => ({
        publicId: file.CloudinaryPublicId,
        resourceType: file.FileType === 'application/pdf' ? 'raw' : 'image',
        deliveryType: file.CloudinaryDeliveryType || 'upload'
      }));

      if (itemIds.length) {
        await database.collection('OrderFile').deleteMany(
          { OrderItemID: { $in: itemIds } },
          { session }
        );
      }
      await database.collection('OrderItem').deleteMany({ OrderID: orderId }, { session });
      await database.collection('Payment').deleteMany({ OrderID: orderId }, { session });
      await database.collection('Queue').deleteMany({ OrderID: orderId }, { session });

      const deletion = await database.collection('Orders').deleteOne({ _id: orderId }, { session });
      if (deletion.deletedCount !== 1) {
        throw new OrderError('Order was not deleted. Refresh the order list and try again.', 409);
      }

      if (order.UserID) {
        const customer = await database.collection('User').findOne(
          { _id: order.UserID },
          { session, projection: { IsGuestCheckout: 1 } }
        );
        if (customer?.IsGuestCheckout) {
          const otherOrders = await database.collection('Orders')
            .countDocuments({ UserID: order.UserID }, { session });
          if (otherOrders === 0) {
            await database.collection('User').deleteOne({ _id: order.UserID }, { session });
          }
        }
      }
    });
  } finally {
    await session.endSession();
  }

  return { assets };
};
