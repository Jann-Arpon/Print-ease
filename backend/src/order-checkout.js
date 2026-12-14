import { OrderError } from './order-errors.js';

const maxOrderItems = 10;
const retailMerchandiseNames = new Set([
  'Eraser Small',
  'Flex Stick Ballpen',
  'Mongol 2 Pencil',
  'Envelope Small',
  'Envelope Long',
  'Folder Short',
  'Folder Long'
]);
const merchandiseFormId = 'merchandiseOrderForm';
const allowedForms = new Set([
  'paperOrderForm',
  'tarpOrderForm',
  'tshirtOrderForm',
  'mugOrderForm',
  merchandiseFormId
]);
const allowedPaymentMethods = new Set(['GCash']);
const fileTypesByForm = {
  paperOrderForm: new Set(['application/pdf']),
  tarpOrderForm: new Set(['image/png', 'image/jpeg']),
  tshirtOrderForm: new Set(['image/png', 'image/jpeg']),
  mugOrderForm: new Set(['image/png', 'image/jpeg'])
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

const prepareMugItem = async (database, options, summary, file) => {
  if (options.mugType !== 'Standard') {
    throw new OrderError('The selected mug option is invalid.');
  }
  const quantity = parsePositiveInteger(options.quantity, 'Quantity', 100);
  const product = await database.collection('Merchandise').findOne({
    ProductName: 'Mug Printing - Standard',
    AvailabilityStatus: 'Available'
  });
  if (!product) {
    throw new OrderError('The standard mug catalog item has not been configured.', 503);
  }

  const unitPriceCents = decimalToCents(product.BasePrice);
  return {
    itemType: 'Merchandise',
    printOptionId: null,
    merchandiseId: product._id,
    productName: 'Mug printing',
    quantity,
    unitPriceCents,
    subtotalCents: unitPriceCents * quantity,
    options: { ...options, mugType: 'Standard' },
    summary,
    file
  };
};

const prepareRetailMerchandiseItem = async (database, options) => {
  const productName = options.productName;
  if (!retailMerchandiseNames.has(productName)) {
    throw new OrderError('That merchandise item is not currently supported.');
  }
  const quantity = parsePositiveInteger(options.quantity, 'Quantity', 100);
  const product = await database.collection('Merchandise').findOne({
    ProductName: productName,
    AvailabilityStatus: 'Available'
  });
  if (!product) {
    throw new OrderError('That merchandise item is not currently available.');
  }

  const unitPriceCents = decimalToCents(product.BasePrice);
  const subtotalCents = unitPriceCents * quantity;
  return {
    itemType: 'Merchandise',
    printOptionId: null,
    merchandiseId: product._id,
    productName,
    quantity,
    unitPriceCents,
    subtotalCents,
    options: { merchandiseKind: 'Retail', productName, quantity: String(quantity) },
    summary: [
      { label: 'Quantity', value: String(quantity) },
      { label: 'Price per item', value: `₱${(unitPriceCents / 100).toFixed(2)}` },
      { label: 'Subtotal', value: `₱${(subtotalCents / 100).toFixed(2)}` }
    ],
    file: null
  };
};

export const prepareOrderDraft = async (database, checkout, files) => {
  if (!checkout || typeof checkout !== 'object' || Array.isArray(checkout)) {
    throw new OrderError('Checkout details are invalid.');
  }
  const customerName = cleanString(checkout.customerName, 'Name', 100);
  const customerPhone = validateCustomerPhone(checkout.customerPhone);
  const paymentMethod = checkout.paymentMethod === undefined
    ? 'GCash'
    : checkout.paymentMethod;
  if (!allowedPaymentMethods.has(paymentMethod)) {
    throw new OrderError('Choose a valid payment method.');
  }
  if (!Array.isArray(checkout.items) || checkout.items.length < 1 || checkout.items.length > maxOrderItems) {
    throw new OrderError(`A checkout must contain between 1 and ${maxOrderItems} items.`);
  }
  if (checkout.items.some(item => !item || !allowedForms.has(item.formId))) {
    throw new OrderError('A cart item is not currently supported for online checkout.');
  }
  const itemsRequiringFiles = checkout.items.filter(item => item.formId !== merchandiseFormId).length;
  if (!Array.isArray(files) || files.length !== itemsRequiringFiles) {
    throw new OrderError('Each cart item must include its design file where required.');
  }

  let totalCents = 0;
  let fileIndex = 0;
  const items = [];
  for (const item of checkout.items) {
    const options = normalizeOptions(item.options);
    let preparedItem;
    if (item.formId === merchandiseFormId) {
      preparedItem = await prepareRetailMerchandiseItem(database, options);
    } else {
      const file = files[fileIndex++];
      if (!fileTypesByForm[item.formId].has(file.mimetype)) {
        throw new OrderError('One of the design files has the wrong file type for its print service.');
      }
      const summary = normalizeSummary(item.summary);
      switch (item.formId) {
        case 'paperOrderForm':
          preparedItem = await preparePaperItem(database, item, options, summary, file);
          break;
        case 'tarpOrderForm':
          preparedItem = await prepareTarpItem(database, options, summary, file);
          break;
        case 'tshirtOrderForm':
          preparedItem = await prepareTshirtItem(database, options, summary, file);
          break;
        case 'mugOrderForm':
          preparedItem = await prepareMugItem(database, options, summary, file);
          break;
        default:
          throw new OrderError('A cart item is not currently supported for online checkout.');
      }
    }
    totalCents += preparedItem.subtotalCents;
    if (!Number.isSafeInteger(totalCents)) {
      throw new OrderError('The order total is too large.');
    }
    items.push(preparedItem);
  }

  return { customerName, customerPhone, paymentMethod, items, totalCents };
};
