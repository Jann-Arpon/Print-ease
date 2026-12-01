import { randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { Decimal128, ObjectId } from 'mongodb';

export class OrderError extends Error {
  constructor(message, statusCode = 400) {
    super(message);
    this.name = 'OrderError';
    this.statusCode = statusCode;
  }
}

const maxOrderItems = 10;
const allowedForms = new Set(['paperOrderForm', 'tarpOrderForm', 'tshirtOrderForm']);
const fileTypesByForm = {
  paperOrderForm: new Set(['application/pdf']),
  tarpOrderForm: new Set(['image/png', 'image/jpeg']),
  tshirtOrderForm: new Set(['image/png', 'image/jpeg'])
};

const cleanString = (value, label, maxLength) => {
  if (typeof value !== 'string') {
    throw new OrderError(`${label} is required.`);
  }
  const cleaned = value.trim();
  if (!cleaned || cleaned.length > maxLength) {
    throw new OrderError(`${label} must be between 1 and ${maxLength} characters.`);
  }
  return cleaned;
};

const parsePositiveInteger = (value, label, maximum) => {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1 || number > maximum) {
    throw new OrderError(`${label} must be a whole number between 1 and ${maximum}.`);
  }
  return number;
};

const parsePositiveMeasurement = (value, label) => {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0 || number > 6) {
    throw new OrderError(`${label} must be greater than 0 and no more than 6 feet.`);
  }
  return number;
};

const normalizeOptions = options => {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    throw new OrderError('One of the cart items has invalid options.');
  }
  const entries = Object.entries(options);
  if (entries.length > 30) {
    throw new OrderError('One of the cart items has too many options.');
  }
  const normalized = {};
  entries.forEach(([key, value]) => {
    if (!/^[a-zA-Z][a-zA-Z0-9_]{0,39}$/.test(key)) {
      throw new OrderError('One of the cart items has an invalid option name.');
    }
    const values = Array.isArray(value) ? value : [value];
    if (values.length > 10 || values.some(entry => typeof entry !== 'string' || entry.length > 500)) {
      throw new OrderError('One of the cart items has an invalid option value.');
    }
    normalized[key] = Array.isArray(value) ? values : values[0];
  });
  return normalized;
};

const normalizeSummary = summary => {
  if (!Array.isArray(summary) || summary.length > 30) {
    throw new OrderError('One of the cart items has an invalid summary.');
  }
  return summary.map(row => ({
    label: cleanString(row?.label, 'Summary label', 80),
    value: cleanString(row?.value || 'Not provided', 'Summary value', 500)
  }));
};

const summaryValue = (summary, label) => summary.find(row => (
  row.label.toLowerCase() === label.toLowerCase()
))?.value;

const decimalToCents = value => {
  const amount = Number(value?.toString());
  if (!Number.isFinite(amount) || amount < 0 || amount > Number.MAX_SAFE_INTEGER / 100) {
    throw new OrderError('The catalog contains an invalid price.', 500);
  }
  return Math.round(amount * 100);
};

const centsToDecimal = cents => Decimal128.fromString((cents / 100).toFixed(2));

const validateCustomerPhone = value => {
  const phone = cleanString(value, 'Phone number', 25);
  const digitCount = phone.replace(/\D/g, '').length;
  if (!/^[+0-9().\-\s]+$/.test(phone) || digitCount < 7 || digitCount > 15) {
    throw new OrderError('Enter a valid phone number.');
  }
  return phone;
};

export const calculateTarpaulinUnitPriceCents = (width, height, pricePerSquareFootCents) => (
  Math.round(width * height * pricePerSquareFootCents)
);

const preparePaperItem = async (database, item, options, summary, file) => {
  const paperTypeNames = {
    plain: 'Plain',
    photo: 'Photopaper',
    vellum: 'Vellum',
    c2s: 'C2S'
  };
  const paperType = paperTypeNames[options.paperType];
  const paperSize = typeof options.paperSize === 'string'
    ? options.paperSize.match(/^(Short|Long|A4|A3)\b/)?.[1]
    : null;
  const colorMode = options.printColor === 'Black and white' ? 'Black' : 'Colored';
  if (!paperType || !paperSize || !['Black and white', 'Color'].includes(options.printColor)) {
    throw new OrderError('The selected paper options are invalid.');
  }

  const copies = parsePositiveInteger(options.copies, 'Copies', 1000);
  const pdfPageCount = parsePositiveInteger(
    item.pdfPageCount || summaryValue(summary, 'PDF pages'),
    'PDF page count',
    10000
  );
  const catalogColorMode = paperType === 'Plain' ? colorMode : 'Colored';
  const printOption = await database.collection('PrintOption').findOne({
    PaperSize: paperSize,
    PaperType: paperType,
    ColorMode: catalogColorMode
  });
  if (!printOption) {
    throw new OrderError('That paper option is not currently available.');
  }

  const quantity = copies * pdfPageCount;
  if (!Number.isSafeInteger(quantity)) {
    throw new OrderError('The paper order quantity is too large.');
  }
  const unitPriceCents = decimalToCents(printOption.Price);
  return {
    itemType: 'Printing',
    printOptionId: printOption._id,
    merchandiseId: null,
    productName: 'Paper printing',
    quantity,
    unitPriceCents,
    subtotalCents: unitPriceCents * quantity,
    options: { ...options, pdfPageCount },
    summary,
    file
  };
};

const prepareTarpItem = async (database, options, summary, file) => {
  const width = parsePositiveMeasurement(options.width, 'Width');
  const height = parsePositiveMeasurement(options.height, 'Height');
  const quantity = parsePositiveInteger(options.quantity, 'Quantity', 100);
  const product = await database.collection('Merchandise').findOne({
    ProductName: 'Custom Tarpaulin (per sq. ft.)',
    AvailabilityStatus: 'Available'
  });
  if (!product) {
    throw new OrderError('The custom tarpaulin catalog item has not been configured.', 503);
  }

  const pricePerSquareFootCents = decimalToCents(product.BasePrice);
  const unitPriceCents = calculateTarpaulinUnitPriceCents(width, height, pricePerSquareFootCents);
  return {
    itemType: 'Merchandise',
    printOptionId: null,
    merchandiseId: product._id,
    productName: 'Custom tarpaulin',
    quantity,
    unitPriceCents,
    subtotalCents: unitPriceCents * quantity,
    options: { ...options, width: String(width), height: String(height) },
    summary,
    file
  };
};

const prepareTshirtItem = async (database, options, summary, file) => {
  const sizes = new Set(['Small', 'Medium', 'Large']);
  const shirtTypes = {
    'Cotton dry': 'Cotton',
    'Active dry': 'Active Dry'
  };
  const shirtColors = new Set(['White', 'Black', 'Maroon', 'Blue', 'Yellow', 'Green']);
  const size = options.shirtSize;
  const shirtType = shirtTypes[options.shirtType];
  const color = options.shirtColor;
  if (!sizes.has(size) || !shirtType || !shirtColors.has(color)) {
    throw new OrderError('The selected T-shirt options are invalid.');
  }
  const quantity = parsePositiveInteger(options.quantity, 'Quantity', 100);
  const productName = `T-Shirt - ${shirtType} - ${size} (Shop supplies shirt)`;
  const product = await database.collection('Merchandise').findOne({
    ProductName: productName,
    AvailabilityStatus: 'Available'
  });
  if (!product) {
    throw new OrderError('That T-shirt option is not currently available.');
  }

  const unitPriceCents = decimalToCents(product.BasePrice);
  return {
    itemType: 'Merchandise',
    printOptionId: null,
    merchandiseId: product._id,
    productName: 'T-shirt printing',
    quantity,
    unitPriceCents,
    subtotalCents: unitPriceCents * quantity,
    options,
    summary,
    file
  };
};

export const prepareOrderDraft = async (database, checkout, files) => {
  if (!checkout || typeof checkout !== 'object' || Array.isArray(checkout)) {
    throw new OrderError('Checkout details are invalid.');
  }
  const customerName = cleanString(checkout.customerName, 'Name', 100);
  const customerPhone = validateCustomerPhone(checkout.customerPhone);
  if (!Array.isArray(checkout.items) || checkout.items.length < 1 || checkout.items.length > maxOrderItems) {
    throw new OrderError(`A checkout must contain between 1 and ${maxOrderItems} items.`);
  }
  if (!Array.isArray(files) || files.length !== checkout.items.length) {
    throw new OrderError('Each cart item must include its design file.');
  }

  let totalCents = 0;
  const items = [];
  for (let index = 0; index < checkout.items.length; index += 1) {
    const item = checkout.items[index];
    if (!item || !allowedForms.has(item.formId)) {
      throw new OrderError('A cart item is not currently supported for online checkout.');
    }
    const file = files[index];
    if (!fileTypesByForm[item.formId].has(file.mimetype)) {
      throw new OrderError('One of the design files has the wrong file type for its print service.');
    }

    const options = normalizeOptions(item.options);
    const summary = normalizeSummary(item.summary);
    const preparedItem = item.formId === 'paperOrderForm'
      ? await preparePaperItem(database, item, options, summary, file)
      : item.formId === 'tarpOrderForm'
        ? await prepareTarpItem(database, options, summary, file)
        : await prepareTshirtItem(database, options, summary, file);
    totalCents += preparedItem.subtotalCents;
    if (!Number.isSafeInteger(totalCents)) {
      throw new OrderError('The order total is too large.');
    }
    items.push(preparedItem);
  }

  return { customerName, customerPhone, items, totalCents };
};

const makeGuestPasswordHash = () => {
  const salt = randomBytes(16);
  const password = randomBytes(32);
  const hash = scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
};

export const createPendingOrder = async ({ client, database, draft, uploadedAssets }) => {
  const orderId = new ObjectId();
  const userId = new ObjectId();
  const username = `guest-${randomUUID()}`;
  const passwordHash = makeGuestPasswordHash();
  const totalAmount = centsToDecimal(draft.totalCents);
  const session = client.startSession();
  let orderNumber;

  try {
    await session.withTransaction(async () => {
      const sequenceCollection = database.collection('OrderSequence');
      await sequenceCollection.updateOne(
        { _id: 'main' },
        { $inc: { value: 1 } },
        { session }
      );
      const sequence = await sequenceCollection.findOne({ _id: 'main' }, { session });
      if (!Number.isSafeInteger(sequence?.value) || sequence.value < 1) {
        throw new OrderError('Could not generate an order number.', 500);
      }
      orderNumber = `PE-${String(sequence.value).padStart(2, '0')}`;

      const orderDate = new Date();
      await database.collection('User').insertOne({
        _id: userId,
        FullName: draft.customerName,
        Username: username,
        PasswordHash: passwordHash,
        Role: 'Customer',
        PhoneNumber: draft.customerPhone,
        IsGuestCheckout: true
      }, { session });

      await database.collection('Orders').insertOne({
        _id: orderId,
        OrderNumber: orderNumber,
        UserID: userId,
        StaffID: null,
        OrderStatus: 'Pending',
        TotalAmount: totalAmount,
        OrderDate: orderDate,
        FulfillmentMethod: 'Pickup',
        PaymentStatus: 'Unpaid'
      }, { session });

      await database.collection('Payment').insertOne({
        OrderID: orderId,
        PaymentMethod: 'Pay in Person',
        Amount: totalAmount,
        PaymentStatus: 'Unpaid'
      }, { session });

      for (let index = 0; index < draft.items.length; index += 1) {
        const item = draft.items[index];
        const orderItemId = new ObjectId();
        await database.collection('OrderItem').insertOne({
          _id: orderItemId,
          OrderID: orderId,
          ItemType: item.itemType,
          PrintOptionID: item.printOptionId,
          MerchandiseID: item.merchandiseId,
          Quantity: item.quantity,
          UnitPrice: centsToDecimal(item.unitPriceCents),
          Subtotal: centsToDecimal(item.subtotalCents),
          ProductName: item.productName,
          Options: item.options,
          Summary: item.summary
        }, { session });

        const file = item.file;
        const asset = uploadedAssets[index];
        await database.collection('OrderFile').insertOne({
          OrderItemID: orderItemId,
          FileName: file.originalname.split(/[\\/]/).pop().slice(0, 255),
          FileType: file.mimetype,
          FileSize: file.size,
          StorageReference: asset.secureUrl,
          CloudinaryPublicId: asset.publicId,
          UploadedAt: new Date()
        }, { session });
      }
    });
  } finally {
    await session.endSession();
  }

  return {
    orderId: orderId.toHexString(),
    orderNumber,
    status: 'Pending',
    paymentStatus: 'Unpaid',
    fulfillmentMethod: 'Pickup',
    totalAmount: (draft.totalCents / 100).toFixed(2),
    message: 'Your order is awaiting admin review. Payment is due in person.'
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
      customerName: customer?.FullName || 'Guest customer',
      customerPhone: customer?.PhoneNumber || 'Not provided',
      fulfillmentMethod: order.FulfillmentMethod || 'Pickup',
      totalAmount: order.TotalAmount.toString(),
      paymentMethod: payment?.PaymentMethod || 'Pay in Person',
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

export const acceptPendingOrder = async ({ client, database, orderId, adminUsername }) => {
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
