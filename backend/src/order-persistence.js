import { createHash, randomBytes, randomUUID, scryptSync } from 'node:crypto';
import { Decimal128, ObjectId } from 'mongodb';
import { OrderError } from './order-errors.js';

const centsToDecimal = cents => Decimal128.fromString((cents / 100).toFixed(2));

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
  const trackingToken = randomBytes(32).toString('hex');
  const trackingTokenHash = createHash('sha256').update(trackingToken).digest('hex');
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
        CustomerName: draft.customerName,
        CustomerPhone: draft.customerPhone,
        StaffID: null,
        TrackingTokenHash: trackingTokenHash,
        OrderStatus: 'Pending',
        TotalAmount: totalAmount,
        OrderDate: orderDate,
        FulfillmentMethod: 'Pickup',
        PaymentStatus: 'Unpaid'
      }, { session });

      await database.collection('Payment').insertOne({
        OrderID: orderId,
        PaymentMethod: draft.paymentMethod,
        Amount: totalAmount,
        PaymentStatus: 'Unpaid'
      }, { session });

      let fileIndex = 0;
      for (const item of draft.items) {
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
        if (!file) {
          continue;
        }
        const asset = uploadedAssets[fileIndex++];
        await database.collection('OrderFile').insertOne({
          OrderItemID: orderItemId,
          FileName: file.originalname.split(/[\\/]/).pop().slice(0, 255),
          FileType: file.mimetype,
          FileSize: file.size,
          StorageReference: asset.secureUrl,
          CloudinaryPublicId: asset.publicId,
          CloudinaryDeliveryType: asset.deliveryType,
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
    trackingToken,
    status: 'Pending',
    paymentMethod: draft.paymentMethod,
    paymentStatus: 'Unpaid',
    fulfillmentMethod: 'Pickup',
    totalAmount: (draft.totalCents / 100).toFixed(2),
    message: 'Your order is awaiting admin review. Online payment has not been verified.'
  };
};
