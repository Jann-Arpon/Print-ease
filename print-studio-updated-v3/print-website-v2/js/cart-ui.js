const cartCountElements = [...document.querySelectorAll('[data-cart-count]')];
const cartList = document.querySelector('[data-cart-items]');
const cartStatus = document.querySelector('[data-cart-status]');
const savedOrdersList = document.querySelector('[data-saved-orders]');
const savedOrdersStatus = document.querySelector('[data-saved-orders-status]');
const checkoutPanel = document.querySelector('[data-checkout-panel]');
const checkoutForm = document.querySelector('[data-checkout-form]');
const checkoutStatus = document.querySelector('[data-checkout-status]');
const checkoutButton = document.querySelector('[data-checkout-submit]');
let checkoutAvailable = false;
let orderSubmitted = false;
let savedOrdersCheckInProgress = false;
let savedOrderDescriptions = new Map();

const renderSavedOrders = () => {
  if (!savedOrdersList) {
    return;
  }

  savedOrdersList.replaceChildren();
  try {
    const orders = window.PrintEaseOrderTracking.getOrders();
    if (!orders.length) {
      savedOrdersStatus.textContent = 'No saved orders yet. Orders you place will appear here.';
      return;
    }

    savedOrdersStatus.textContent = `${orders.length} saved ${orders.length === 1 ? 'order' : 'orders'}.`;
    orders.forEach(order => {
      const card = document.createElement('article');
      card.className = 'saved-order-card';

      const details = document.createElement('div');
      details.className = 'saved-order-details';
      const heading = document.createElement('h3');
      heading.textContent = order.orderNumber;
      const description = document.createElement('p');
      description.className = 'saved-order-description';
      description.textContent = savedOrderDescriptions.get(order.trackingToken) || '';
      description.hidden = !description.textContent;
      details.append(heading, description);

      const actions = document.createElement('div');
      actions.className = 'saved-order-actions';

      const trackingLink = document.createElement('a');
      trackingLink.className = 'cart-action-button';
      trackingLink.href = `track-order.html#${encodeURIComponent(order.trackingToken)}`;
      trackingLink.textContent = 'Check status';

      actions.append(trackingLink);
      card.append(details, actions);
      savedOrdersList.append(card);
    });
  } catch (error) {
    console.error('Could not load saved order links.', error);
    savedOrdersStatus.textContent = error.message || 'Could not load saved order links.';
  }
};

const reconcileSavedOrders = async () => {
  if (savedOrdersCheckInProgress) {
    return;
  }
  savedOrdersCheckInProgress = true;

  try {
    const orders = window.PrintEaseOrderTracking.getOrders();
    if (!orders.length) {
      renderSavedOrders();
      return;
    }

    const response = await fetch('/api/order-tracking/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tokens: orders.map(order => order.trackingToken) })
    });
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.error || 'Could not verify saved order links.');
    }
    if (!Array.isArray(result.availableTokens)) {
      throw new Error('The saved order link check returned an invalid response.');
    }

    const availableTokens = new Set(result.availableTokens);
    if (!Array.isArray(result.orderSummaries)) {
      throw new Error('The saved order summary check returned an invalid response.');
    }
    const descriptions = new Map();
    result.orderSummaries.forEach(order => {
      if (
        !order
        || !availableTokens.has(order.trackingToken)
        || typeof order.description !== 'string'
        || !order.description.trim()
      ) {
        throw new Error('The saved order summary check returned an invalid response.');
      }
      descriptions.set(order.trackingToken, order.description);
    });
    if (descriptions.size !== availableTokens.size) {
      throw new Error('The saved order summary check returned an incomplete response.');
    }
    savedOrderDescriptions = descriptions;

    orders
      .filter(order => !availableTokens.has(order.trackingToken))
      .forEach(order => window.PrintEaseOrderTracking.removeOrder(order.orderNumber));
    renderSavedOrders();
  } catch (error) {
    console.error('Could not verify saved order links.', error);
    renderSavedOrders();
    if (savedOrdersStatus) {
      savedOrdersStatus.textContent = 'Could not verify saved order links. They have been kept; try again later.';
    }
  } finally {
    savedOrdersCheckInProgress = false;
  }
};

const formatCartFileSize = bytes => bytes < 1024
  ? `${bytes} bytes`
  : `${(bytes / 1024).toFixed(1)} KB`;

const updateCartCount = async () => {
  try {
    const items = await window.PrintEaseCart.getItems();
    cartCountElements.forEach(element => {
      element.textContent = String(items.length);
    });
  } catch (error) {
    console.error('Could not read the local cart count.', error);
    cartCountElements.forEach(element => {
      element.textContent = '—';
    });
  }
};

const checkCheckoutAvailability = async () => {
  if (!checkoutForm) {
    return;
  }

  try {
    const response = await fetch('/api/checkout/status');
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.error || 'Could not check checkout availability.');
    }
    checkoutAvailable = result.available === true;
    checkoutButton.disabled = !checkoutAvailable;
    checkoutStatus.textContent = result.message
      || 'Your order will be reviewed by staff before entering the production queue.';
  } catch (error) {
    console.error('Could not check checkout availability.', error);
    checkoutAvailable = false;
    checkoutButton.disabled = true;
    checkoutStatus.textContent = 'Start the Print-ease backend to place an order.';
  }
};

const renderCartItems = async () => {
  if (!cartList) {
    return;
  }

  cartList.replaceChildren();
  cartStatus.textContent = 'Loading your cart...';

  try {
    const items = await window.PrintEaseCart.getItems();
    if (checkoutPanel) {
      checkoutPanel.hidden = items.length === 0;
      checkoutButton.disabled = !checkoutAvailable || items.length === 0;
    }
    cartStatus.textContent = items.length
      ? `${items.length} ${items.length === 1 ? 'item' : 'items'} in your cart.`
      : 'Your cart is empty.';

    for (const item of items) {
      const fileAnalysis = item.file
        ? item.file.analysis || await window.PrintEaseDesignFiles.analyze(
          item.file.blob,
          item.formId,
          item.options
        )
        : null;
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

      if (item.file) {
        const fileLabel = document.createElement('p');
        fileLabel.className = 'cart-item-file';
        fileLabel.textContent = `Design file: ${item.file.name} (${formatCartFileSize(item.file.size)})`;
        card.append(fileLabel);

        const fileCheck = document.createElement('div');
        fileCheck.className = 'design-file-check cart-design-file-check';
        window.PrintEaseDesignFiles.renderCheck(fileCheck, fileAnalysis);
        card.append(fileCheck);
      }

      const actions = document.createElement('div');
      actions.className = 'cart-item-actions';

      if (item.file) {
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

        const downloadButton = document.createElement('button');
        downloadButton.className = 'cart-action-button';
        downloadButton.type = 'button';
        downloadButton.textContent = 'Download design';
        downloadButton.addEventListener('click', () => {
          const fileUrl = URL.createObjectURL(item.file.blob);
          const downloadLink = document.createElement('a');
          downloadLink.href = fileUrl;
          downloadLink.download = item.file.name;
          downloadLink.click();
          window.setTimeout(() => URL.revokeObjectURL(fileUrl), 1000);
        });
        actions.append(previewButton, downloadButton);
      }

      const removeButton = document.createElement('button');
      removeButton.className = 'cart-action-button cart-action-button--secondary';
      removeButton.type = 'button';
      removeButton.textContent = 'Remove';
      removeButton.addEventListener('click', async () => {
        removeButton.disabled = true;
        try {
          await window.PrintEaseCart.removeItem(item.id);
          await renderCartItems();
          await updateCartCount();
        } catch (error) {
          console.error('Could not remove the cart item.', error);
          cartStatus.textContent = 'Could not remove this item. Please try again.';
          removeButton.disabled = false;
        }
      });

      actions.append(removeButton);
      card.append(actions);
      cartList.append(card);
    }
    await updateCartCount();
  } catch (error) {
    console.error('Could not load the local cart.', error);
    cartStatus.textContent = 'Could not load your cart. Check that this browser allows local storage for this site.';
    await updateCartCount();
  }
};

if (checkoutForm) {
  checkoutForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (orderSubmitted || !checkoutForm.reportValidity()) {
      return;
    }

    checkoutButton.disabled = true;
    checkoutStatus.textContent = 'Submitting your order for review...';
    try {
      const paymentMethod = checkoutForm.elements.paymentMethod.value;
      const items = await window.PrintEaseCart.getItems();
      if (!items.length) {
        throw new Error('Your cart is empty.');
      }

      const formData = new FormData();
      formData.append('checkout', JSON.stringify({
        customerName: checkoutForm.elements.customerName.value.trim(),
        customerPhone: checkoutForm.elements.customerPhone.value.trim(),
        paymentMethod,
        items: items.map(item => ({
          id: item.id,
          formId: item.formId,
          options: item.options,
          summary: item.summary,
          pdfPageCount: item.pdfPageCount,
          ...(item.file ? {
            file: {
              name: item.file.name,
              type: item.file.type,
              size: item.file.size
            }
          } : {})
        }))
      }));
      for (const item of items) {
        if (!item.file) {
          continue;
        }
        const uploadBlob = await window.PrintEaseCart.prepareFileForUpload(item.file);
        formData.append('files', uploadBlob, item.file.name);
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
      let cartCleanupFailed = false;
      try {
        await window.PrintEaseCart.clear();
        await renderCartItems();
        await updateCartCount();
      } catch (error) {
        console.error('The order was submitted, but its local cart could not be cleared.', error);
        cartCleanupFailed = true;
      }

      checkoutForm.reset();
      checkoutForm.hidden = true;
      cartStatus.replaceChildren(document.createTextNode(trackingSaved
        ? `Order ${result.orderNumber} submitted. Its tracking link is saved under My orders in this browser.`
        : `Order ${result.orderNumber} submitted, but its link could not be saved. Keep the private link below.`));
      if (cartCleanupFailed) {
        cartStatus.append(document.createTextNode(' Your cart is still saved here; do not submit it again.'));
      }
      const trackingLink = document.createElement('a');
      trackingLink.href = `track-order.html#${encodeURIComponent(result.trackingToken)}`;
      trackingLink.textContent = `Track order ${result.orderNumber}`;
      cartStatus.append(document.createElement('br'), trackingLink);
      renderSavedOrders();
      reconcileSavedOrders();
      checkoutStatus.textContent = '';
    } catch (error) {
      console.error('Could not submit the order.', error);
      checkoutStatus.textContent = error.message || 'Could not submit your order. Please try again.';
    } finally {
      checkoutButton.disabled = !checkoutAvailable || orderSubmitted;
    }
  });
}

window.addEventListener('cart:updated', updateCartCount);
updateCartCount();
reconcileSavedOrders();
window.setInterval(reconcileSavedOrders, 60_000);
renderCartItems();
checkCheckoutAvailability();
