const paymentQrOpen = document.querySelector('[data-payment-qr-open]');
const paymentQrDialog = document.querySelector('[data-payment-qr-dialog]');
const paymentQrDone = document.querySelector('[data-payment-qr-done]');
let returnFocusElement = null;

if (paymentQrOpen && paymentQrDialog && paymentQrDone) {
  const closePaymentQr = restoreFocus => {
    paymentQrDialog.hidden = true;
    document.body.classList.remove('payment-qr-open');
    if (restoreFocus && returnFocusElement) {
      returnFocusElement.focus();
    }
    returnFocusElement = null;
  };

  const openPaymentQr = () => {
    returnFocusElement = paymentQrOpen;
    paymentQrDialog.hidden = false;
    document.body.classList.add('payment-qr-open');
    paymentQrDone.focus();
  };

  paymentQrOpen.addEventListener('click', openPaymentQr);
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
