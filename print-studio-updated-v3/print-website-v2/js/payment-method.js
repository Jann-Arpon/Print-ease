const paymentChoices = [...document.querySelectorAll('[data-payment-choice]')];
const paymentMethodInput = document.querySelector('[data-payment-method]');
const paymentQrDialog = document.querySelector('[data-payment-qr-dialog]');
const paymentQrDone = document.querySelector('[data-payment-qr-done]');
let returnFocusElement = null;

if (paymentChoices.length && paymentMethodInput && paymentQrDialog && paymentQrDone) {
  const setPaymentMethod = method => {
    paymentMethodInput.value = method;
    paymentChoices.forEach(choice => {
      const selected = choice.dataset.paymentChoice === method;
      choice.classList.toggle('checkout-payment-choice--selected', selected);
      choice.setAttribute('aria-pressed', String(selected));
    });
  };

  const closePaymentQr = restoreFocus => {
    paymentQrDialog.hidden = true;
    document.body.classList.remove('payment-qr-open');
    if (restoreFocus && returnFocusElement) {
      returnFocusElement.focus();
    }
    returnFocusElement = null;
  };

  const openPaymentQr = choice => {
    returnFocusElement = choice;
    paymentQrDialog.hidden = false;
    document.body.classList.add('payment-qr-open');
    paymentQrDone.focus();
  };

  paymentChoices.forEach(choice => {
    choice.addEventListener('click', () => {
      const method = choice.dataset.paymentChoice;
      setPaymentMethod(method);
      if (method === 'GCash') {
        openPaymentQr(choice);
      } else {
        closePaymentQr(false);
      }
    });
  });

  paymentMethodInput.form.addEventListener('reset', () => {
    window.setTimeout(() => setPaymentMethod(paymentMethodInput.defaultValue), 0);
  });
  paymentQrDone.addEventListener('click', () => closePaymentQr(true));
  paymentQrDialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      closePaymentQr(true);
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      paymentQrDone.focus();
    }
  });
}
