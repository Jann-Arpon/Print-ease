const cartCountElements = [...document.querySelectorAll('[data-cart-count]')];
const cartList = document.querySelector('[data-cart-items]');
const cartStatus = document.querySelector('[data-cart-status]');
const checkoutPanel = document.querySelector('[data-checkout-panel]');
const checkoutForm = document.querySelector('[data-checkout-form]');
const checkoutStatus = document.querySelector('[data-checkout-status]');
const checkoutButton = document.querySelector('[data-checkout-submit]');
let checkoutAvailable = false;
let orderSubmitted = false;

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

    items.forEach(item => {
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

      const fileLabel = document.createElement('p');
      fileLabel.className = 'cart-item-file';
      fileLabel.textContent = `Design file: ${item.file.name} (${formatCartFileSize(item.file.size)})`;
      card.append(fileLabel);

      const actions = document.createElement('div');
      actions.className = 'cart-item-actions';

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

      actions.append(downloadButton, removeButton);
      card.append(actions);
      cartList.append(card);
    });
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
          file: {
            name: item.file.name,
            type: item.file.type,
            size: item.file.size
          }
        }))
      }));
      items.forEach(item => {
        formData.append('files', item.file.blob, item.file.name);
      });

      const response = await fetch('/api/orders', {
        method: 'POST',
        body: formData
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || 'Could not submit your order.');
      }

      orderSubmitted = true;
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
      cartStatus.replaceChildren(document.createTextNode(
        `Order ${result.orderNumber} submitted. Save this private link to check status updates.`
      ));
      if (cartCleanupFailed) {
        cartStatus.append(document.createTextNode(' Your cart is still saved here; do not submit it again.'));
      }
      const trackingLink = document.createElement('a');
      trackingLink.href = `track-order.html#${encodeURIComponent(result.trackingToken)}`;
      trackingLink.textContent = `Track order ${result.orderNumber}`;
      cartStatus.append(document.createElement('br'), trackingLink);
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
renderCartItems();
checkCheckoutAvailability();
