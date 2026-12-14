const checkoutPanel = document.querySelector('[data-buy-now-panel]');
const checkoutForm = document.querySelector('[data-buy-now-form]');
const checkoutStatus = document.querySelector('[data-buy-now-checkout-status]');
const orderConfirmation = document.querySelector('[data-buy-now-confirmation]');
const checkoutButton = document.querySelector('[data-buy-now-submit]');
const itemContainer = document.querySelector('[data-buy-now-item]');
const pageStatus = document.querySelector('[data-buy-now-status]');
const cancelLink = document.querySelector('[data-buy-now-cancel]');
const itemId = new URLSearchParams(window.location.search).get('item');
let checkoutAvailable = false;
let buyNowItem = null;
let orderSubmitted = false;

const formatFileSize = bytes => bytes < 1024
  ? `${bytes} bytes`
  : `${(bytes / 1024).toFixed(1)} KB`;

const renderItem = (item, analysis) => {
  const card = document.createElement('article');
  card.className = 'cart-item';

  const heading = document.createElement('h2');
  heading.textContent = item.productName;
  card.append(heading);

  const details = document.createElement('dl');
  details.className = 'cart-item-details';
  item.summary.forEach(row => {
    const detail = document.createElement('div');
    const label = document.createElement('dt');
    label.textContent = row.label;
    const value = document.createElement('dd');
    value.textContent = row.value;
    detail.append(label, value);
    details.append(detail);
  });
  card.append(details);

  const actions = document.createElement('div');
  actions.className = 'cart-item-actions';
  if (item.file) {
    const fileLabel = document.createElement('p');
    fileLabel.className = 'cart-item-file';
    fileLabel.textContent = `Design file: ${item.file.name} (${formatFileSize(item.file.size)})`;
    card.append(fileLabel);

    const fileCheck = document.createElement('div');
    fileCheck.className = 'design-file-check cart-design-file-check';
    window.PrintEaseDesignFiles.renderCheck(fileCheck, analysis);
    card.append(fileCheck);

    const previewButton = document.createElement('button');
    previewButton.className = 'cart-action-button';
    previewButton.type = 'button';
    previewButton.textContent = 'Preview design';
    previewButton.addEventListener('click', () => {
      window.PrintEaseDesignFiles.showPreview(
        item.file.blob,
        item.file.name,
        item.file.type
      );
    });
    actions.append(previewButton);
  }
  card.append(actions);
  itemContainer.replaceChildren(card);
};

const checkCheckoutAvailability = async () => {
  try {
    const response = await fetch('/api/checkout/status');
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.error || 'Could not check checkout availability.');
    }
    checkoutAvailable = result.available === true;
    checkoutStatus.textContent = result.message
      || 'Your order will be reviewed by staff.';
  } catch (error) {
    console.error('Could not check checkout availability.', error);
    checkoutAvailable = false;
    checkoutStatus.textContent = 'Start the Print-ease backend to place an order.';
  }
  checkoutButton.disabled = !checkoutAvailable || !buyNowItem || orderSubmitted;
};

const initialize = async () => {
  if (!itemId) {
    pageStatus.textContent = 'No direct checkout item was selected. Return to a product and choose Buy now.';
    return;
  }

  try {
    buyNowItem = await window.PrintEaseCart.getBuyNow(itemId);
    if (!buyNowItem) {
      pageStatus.textContent = 'This direct checkout item is no longer available. Return to the product and choose Buy now again.';
      return;
    }

    const analysis = buyNowItem.file
      ? buyNowItem.file.analysis || await window.PrintEaseDesignFiles.analyze(
        buyNowItem.file.blob,
        buyNowItem.formId,
        buyNowItem.options
      )
      : null;
    renderItem(buyNowItem, analysis);
    pageStatus.textContent = '';
    document.querySelector('h1').textContent = buyNowItem.file ? 'Print Now' : 'Buy now';
    if (!buyNowItem.file) {
      cancelLink.href = 'index.html#merchandise-heading';
    }
    checkoutPanel.hidden = false;
    await checkCheckoutAvailability();
  } catch (error) {
    console.error('Could not load the direct checkout item.', error);
    pageStatus.textContent = 'Could not load this item from browser storage. Return to the product and try again.';
  }
};

checkoutForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!checkoutAvailable || !buyNowItem || orderSubmitted || !checkoutForm.reportValidity()) {
    return;
  }

  checkoutButton.disabled = true;
  checkoutStatus.textContent = 'Submitting your order for review...';
  try {
    const paymentMethod = checkoutForm.elements.paymentMethod.value;
    const formData = new FormData();
    formData.append('checkout', JSON.stringify({
      customerName: checkoutForm.elements.customerName.value.trim(),
      customerPhone: checkoutForm.elements.customerPhone.value.trim(),
      paymentMethod,
      items: [{
        id: buyNowItem.id,
        formId: buyNowItem.formId,
        options: buyNowItem.options,
        summary: buyNowItem.summary,
        pdfPageCount: buyNowItem.pdfPageCount,
        ...(buyNowItem.file ? {
          file: {
            name: buyNowItem.file.name,
            type: buyNowItem.file.type,
            size: buyNowItem.file.size
          }
        } : {})
      }]
    }));
    if (buyNowItem.file) {
      const uploadBlob = await window.PrintEaseCart.prepareFileForUpload(buyNowItem.file);
      formData.append('files', uploadBlob, buyNowItem.file.name);
    }

    const response = await fetch('/api/orders', {
      method: 'POST',
      body: formData
    });
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.error || 'Could not submit your order.');
    }

    orderSubmitted = true;
    let trackingSaved = true;
    try {
      window.PrintEaseOrderTracking.saveOrder({
        orderNumber: result.orderNumber,
        trackingToken: result.trackingToken
      });
    } catch (error) {
      trackingSaved = false;
      console.error('The order was submitted, but its tracking link could not be saved.', error);
    }
    checkoutForm.hidden = true;
    orderConfirmation.hidden = false;
    orderConfirmation.textContent = trackingSaved
      ? `Order ${result.orderNumber} submitted. Its link is saved under My orders in this browser. `
      : `Order ${result.orderNumber} submitted, but its link could not be saved. Keep this private link. `;
    const trackingLink = document.createElement('a');
    trackingLink.href = `track-order.html#${encodeURIComponent(result.trackingToken)}`;
    trackingLink.textContent = `Track order ${result.orderNumber}`;
    orderConfirmation.append(trackingLink);
    try {
      await window.PrintEaseCart.clearBuyNow(itemId);
    } catch (error) {
      console.error('The order was submitted, but its local checkout item could not be cleared.', error);
      orderConfirmation.append(document.createTextNode(' This item is still saved in this browser; do not submit it again.'));
    }
  } catch (error) {
    console.error('Could not submit the direct checkout order.', error);
    checkoutStatus.textContent = error.message || 'Could not submit your order. Please try again.';
    checkoutButton.disabled = false;
  }
});

cancelLink.addEventListener('click', async event => {
  if (!itemId) {
    return;
  }
  event.preventDefault();
  try {
    await window.PrintEaseCart.clearBuyNow(itemId);
  } catch (error) {
    console.error('Could not clear the cancelled direct checkout item.', error);
  }
  window.location.href = cancelLink.href;
});

initialize();
