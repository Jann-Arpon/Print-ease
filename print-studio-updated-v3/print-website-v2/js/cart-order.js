const cartOrderForm = document.querySelector(
  '#paperOrderForm, #pictureOrderForm, #stickerOrderForm, #flyerOrderForm, #brochureOrderForm, #tarpOrderForm, #tshirtOrderForm, #mugOrderForm'
);

if (cartOrderForm) {
  const addToCartButton = cartOrderForm.querySelector('[data-add-to-cart]');
  const buyNowButton = cartOrderForm.querySelector('[data-buy-now]');
  const fileInput = cartOrderForm.querySelector('input[type="file"]');
  const reviewStep = [...cartOrderForm.querySelectorAll(
    '[data-paper-step], [data-picture-step], [data-print-step], [data-tarp-step], [data-sticker-step], [data-tshirt-step], [data-mug-step]'
  )].pop();
  const cartStatus = document.createElement('p');
  cartStatus.className = 'cart-order-status';
  cartStatus.setAttribute('role', 'status');
  cartStatus.setAttribute('aria-live', 'polite');

  if (addToCartButton && buyNowButton && fileInput && reviewStep) {
    const actions = addToCartButton.parentElement;
    actions.insertAdjacentElement('afterend', cartStatus);
    addToCartButton.disabled = false;
    buyNowButton.disabled = false;

    const collectOptions = () => {
      const options = {};
      [...cartOrderForm.elements].forEach(field => {
        if (!field.name || field.type === 'file' || field.type === 'button' || field.type === 'submit') {
          return;
        }
        if ((field.type === 'radio' || field.type === 'checkbox') && !field.checked) {
          return;
        }

        if (Object.prototype.hasOwnProperty.call(options, field.name)) {
          options[field.name] = Array.isArray(options[field.name])
            ? [...options[field.name], field.value]
            : [options[field.name], field.value];
        } else {
          options[field.name] = field.value;
        }
      });
      return options;
    };

    const saveOrderItem = async destination => {
      const file = fileInput.files[0];
      if (!file) {
        cartStatus.textContent = 'Choose a design file before continuing.';
        return;
      }
      if (file.size > 20 * 1024 * 1024) {
        cartStatus.textContent = 'Design files must be 20 MB or smaller.';
        return;
      }

      if (destination === 'cart') {
        try {
          const currentItems = await window.PrintEaseCart.getItems();
          const currentFileSize = currentItems.reduce((total, item) => total + (item.file?.size || 0), 0);
          if (currentItems.length >= 10) {
            cartStatus.textContent = 'An order can contain up to 10 items.';
            return;
          }
          if (currentFileSize + file.size > 50 * 1024 * 1024) {
            cartStatus.textContent = 'All design files in an order must total 50 MB or less.';
            return;
          }
        } catch (error) {
          console.error('Could not check the existing cart.', error);
          cartStatus.textContent = 'Could not read your cart. Check available browser storage and try again.';
          return;
        }
      }

      const summary = [...reviewStep.querySelectorAll('dl > div')].map(row => ({
        label: row.querySelector('dt')?.textContent.trim() || '',
        value: row.querySelector('dd')?.textContent.trim() || ''
      })).filter(row => row.label);
      const pdfPageCount = Number(summary.find(row => row.label === 'PDF pages')?.value) || null;
      const productName = cartOrderForm.closest('section')?.querySelector('h1')?.textContent.trim()
        || cartOrderForm.id.replace(/OrderForm$/, '');

      addToCartButton.disabled = true;
      buyNowButton.disabled = true;
      cartStatus.textContent = destination === 'cart'
        ? 'Saving this design and its options on this device...'
        : 'Preparing direct checkout...';

      try {
        const analysis = await window.PrintEaseDesignFiles.analyze(file, cartOrderForm);
        const orderItem = {
          productName,
          formId: cartOrderForm.id,
          options: collectOptions(),
          summary,
          pdfPageCount,
          file: {
            name: file.name,
            type: file.type || 'application/octet-stream',
            size: file.size,
            blob: file,
            analysis
          }
        };
        if (destination === 'cart') {
          await window.PrintEaseCart.addItem(orderItem);
          window.dispatchEvent(new Event('cart:updated'));
          window.location.href = '../services.html';
        } else {
          const buyNowItem = await window.PrintEaseCart.saveBuyNow(orderItem);
          window.location.href = `../checkout.html?item=${encodeURIComponent(buyNowItem.id)}`;
        }
      } catch (error) {
        console.error('Could not prepare this order item.', error);
        cartStatus.textContent = 'Could not save this design. Check available browser storage and try again.';
      } finally {
        addToCartButton.disabled = false;
        buyNowButton.disabled = false;
      }
    };

    addToCartButton.addEventListener('click', () => saveOrderItem('cart'));
    buyNowButton.addEventListener('click', () => saveOrderItem('buy-now'));
  }
}
