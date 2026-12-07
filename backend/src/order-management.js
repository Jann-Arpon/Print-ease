import { createHash } from 'node:crypto';
import { ObjectId } from 'mongodb';
import { OrderError } from './order-errors.js';

export const getOrderTrackingStatus = async (database, token) => {
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) {
    return null;
  }

  const trackingTokenHash = createHash('sha256').update(token).digest('hex');
  const order = await database.collection('Orders').findOne(
    { TrackingTokenHash: trackingTokenHash },
    {
      projection: {
        OrderNumber: 1,
        OrderStatus: 1,
        OrderDate: 1,
        AcceptedAt: 1,
        ProcessingAt: 1,
        ReadyForPickupAt: 1,
        CompletedAt: 1,
        RejectedAt: 1
      }
    }
  );
  if (!order) {
    return null;
  }

  const lastUpdated = order.RejectedAt
    || order.CompletedAt
    || order.ReadyForPickupAt
    || order.ProcessingAt
    || order.AcceptedAt
    || order.OrderDate;
  if (!(lastUpdated instanceof Date) || Number.isNaN(lastUpdated.getTime())) {
    throw new OrderError('Order tracking data is invalid.', 500);
  }

  return {
    orderNumber: order.OrderNumber,
    status: order.RejectedAt || order.OrderStatus === 'Cancelled'
      ? 'Rejected'
      : order.OrderStatus,
    lastUpdated: lastUpdated.toISOString()
  };
};

export const listAdminOrders = async (database, status) => {
  const orderFilter = status === 'Rejected'
    ? { OrderStatus: 'Cancelled', RejectedAt: { $exists: true } }
    : status === 'Queued'
      ? { OrderStatus: { $in: ['Queued', 'Processing', 'Ready for Pickup'] } }
      : { OrderStatus: status };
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
    const list = itemsByOrderId.get(key) || [];
    list.push({
      productName: item.ProductName || item.ItemType,
      quantity: item.Quantity,
      subtotal: item.Subtotal.toString(),
      options: item.Options || {},
      summary: item.Summary || [],
      file: filesByItemId.has(item._id.toHexString())
        ? {
          name: filesByItemId.get(item._id.toHexString()).FileName,
          url: filesByItemId.get(item._id.toHexString()).StorageReference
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
      status: order.RejectedAt ? 'Rejected' : order.OrderStatus,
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
        resourceType: file.FileType === 'application/pdf' ? 'raw' : 'image'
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
