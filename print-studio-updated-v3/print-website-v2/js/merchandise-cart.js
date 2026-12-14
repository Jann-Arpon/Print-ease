const merchandiseSelectButtons = [...document.querySelectorAll('[data-merchandise-select]')];
const merchandiseDialog = document.querySelector('[data-merchandise-dialog]');
const merchandiseTitle = document.querySelector('[data-merchandise-title]');
const merchandiseImage = document.querySelector('[data-merchandise-image]');
const merchandiseUnitPrice = document.querySelector('[data-merchandise-unit-price]');
const merchandiseQuantity = document.querySelector('[data-merchandise-quantity]');
const merchandiseSubtotal = document.querySelector('[data-merchandise-subtotal]');
const merchandiseStatus = document.querySelector('[data-merchandise-status]');
const merchandiseCartNotice = document.querySelector('[data-merchandise-cart-notice]');
const merchandiseAddButton = document.querySelector('[data-merchandise-add]');
const merchandiseBuyNowButton = document.querySelector('[data-merchandise-buy-now]');
let selectedMerchandise = null;
let purchaseInProgress = false;

const formatPeso = amount => `₱${amount.toFixed(2)}`;

const updateMerchandiseSubtotal = () => {
  const quantity = Number(merchandiseQuantity.value);
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100) {
    merchandiseQuantity.setCustomValidity('Choose a quantity from 1 to 100.');
    merchandiseSubtotal.textContent = 'Enter a quantity from 1 to 100.';
    return false;
  }
  merchandiseQuantity.setCustomValidity('');
  merchandiseSubtotal.textContent = `Subtotal: ${formatPeso(selectedMerchandise.unitPrice * quantity)}`;
  return true;
};

const saveMerchandise = async destination => {
  if (purchaseInProgress || !selectedMerchandise || !updateMerchandiseSubtotal()) {
    merchandiseQuantity.reportValidity();
    return;
  }

  purchaseInProgress = true;
  merchandiseAddButton.disabled = true;
  merchandiseBuyNowButton.disabled = true;
  merchandiseStatus.textContent = destination === 'cart'
    ? 'Adding item to your cart...'
    : 'Preparing checkout...';
  try {
    if (destination === 'cart') {
      const currentItems = await window.PrintEaseCart.getItems();
      if (currentItems.length >= 10) {
        throw new Error('An order can contain up to 10 items.');
      }
    }

    const quantity = Number(merchandiseQuantity.value);
    const price = formatPeso(selectedMerchandise.unitPrice);
    const item = {
      formId: 'merchandiseOrderForm',
      productName: selectedMerchandise.productName,
      options: {
        productName: selectedMerchandise.productName,
        quantity: String(quantity)
      },
      summary: [
        { label: 'Quantity', value: String(quantity) },
        { label: 'Price per item', value: price },
        {
          label: 'Subtotal',
          value: formatPeso(selectedMerchandise.unitPrice * quantity)
        }
      ]
    };

    if (destination === 'cart') {
      await window.PrintEaseCart.addItem(item);
      window.dispatchEvent(new Event('cart:updated'));
      merchandiseCartNotice.textContent = `${selectedMerchandise.productName} added to your cart.`;
      merchandiseCartNotice.hidden = false;
      merchandiseDialog.close();
      return;
    }

    const buyNowItem = await window.PrintEaseCart.saveBuyNow(item);
    window.location.href = `checkout.html?item=${encodeURIComponent(buyNowItem.id)}`;
  } catch (error) {
    console.error('Could not prepare the merchandise order.', error);
    merchandiseStatus.textContent = error.message
      || 'Could not prepare this item. Check browser storage and try again.';
  } finally {
    purchaseInProgress = false;
    merchandiseAddButton.disabled = false;
    merchandiseBuyNowButton.disabled = false;
  }
};

merchandiseSelectButtons.forEach(button => {
  button.addEventListener('click', () => {
    const image = button.querySelector('img');
    selectedMerchandise = {
      productName: button.dataset.productName,
      unitPrice: Number(button.dataset.unitPrice),
      imageSource: image.src,
      imageAlt: image.alt || button.dataset.productName
    };
    merchandiseTitle.textContent = selectedMerchandise.productName;
    merchandiseImage.src = selectedMerchandise.imageSource;
    merchandiseImage.alt = selectedMerchandise.imageAlt;
    merchandiseUnitPrice.textContent = `Price per item: ${formatPeso(selectedMerchandise.unitPrice)}`;
    merchandiseQuantity.value = '1';
    merchandiseStatus.textContent = '';
    updateMerchandiseSubtotal();
    merchandiseDialog.showModal();
  });
});

merchandiseQuantity.addEventListener('input', updateMerchandiseSubtotal);
merchandiseAddButton.addEventListener('click', () => saveMerchandise('cart'));
merchandiseBuyNowButton.addEventListener('click', () => saveMerchandise('buy-now'));
document.querySelector('[data-merchandise-close]').addEventListener('click', () => {
  merchandiseDialog.close();
});
merchandiseDialog.addEventListener('click', event => {
  if (event.target === merchandiseDialog) {
    merchandiseDialog.close();
  }
});
