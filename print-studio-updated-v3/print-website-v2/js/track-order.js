const trackingMessage = document.querySelector('[data-tracking-message]');
const trackingDetails = document.querySelector('[data-tracking-details]');
const orderNumber = document.querySelector('[data-tracking-number]');
const orderDescription = document.querySelector('[data-tracking-description]');
const orderStatus = document.querySelector('[data-tracking-status]');
const lastUpdated = document.querySelector('[data-tracking-updated]');
const refreshButton = document.querySelector('[data-tracking-refresh]');
const cancelButton = document.querySelector('[data-tracking-cancel]');
const trackingToken = window.location.hash.slice(1);
const statusMessages = {
  Pending: 'Received — waiting for staff review.',
  Queued: 'Accepted — waiting in the production queue.',
  Processing: 'Your order is being prepared.',
  'Ready for Pickup': 'Your order is ready for pickup.',
  Completed: 'Your order has been completed.',
  Rejected: 'This order was not accepted. Please contact the print shop for details.',
  Cancelled: 'You cancelled this order.'
};
let refreshing = false;
let cancelling = false;
let customerCancellationConfirmed = false;

const refreshOrderStatus = async (quiet = false) => {
  if (refreshing) {
    return;
  }
  refreshing = true;
  refreshButton.disabled = true;
  if (!quiet) {
    trackingMessage.textContent = 'Checking your order status...';
  }

  try {
    const response = await fetch('/api/order-tracking', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: trackingToken })
    });
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.error || 'Could not load this order status.');
    }

    const order = result.order;
    if (customerCancellationConfirmed && order.status !== 'Cancelled') {
      return;
    }
    orderNumber.textContent = order.orderNumber;
    orderDescription.textContent = order.description;
    orderStatus.textContent = order.status;
    const updatedAt = new Date(order.lastUpdated);
    lastUpdated.textContent = Number.isNaN(updatedAt.getTime())
      ? 'Not available'
      : updatedAt.toLocaleString();
    trackingDetails.hidden = false;
    trackingMessage.textContent = statusMessages[order.status] || 'Your order status has been updated.';
    cancelButton.hidden = !['Pending', 'Queued'].includes(order.status);
  } catch (error) {
    console.error('Could not load order tracking status.', error);
    trackingMessage.textContent = error.message || 'Could not load this order status. Try again.';
  } finally {
    refreshing = false;
    refreshButton.disabled = false;
  }
};

const cancelOrder = async () => {
  if (cancelling || !window.confirm('Cancel this order? This cannot be undone.')) {
    return;
  }
  cancelling = true;
  cancelButton.disabled = true;
  trackingMessage.textContent = 'Cancelling your order...';
  try {
    const response = await fetch('/api/order-tracking/cancel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token: trackingToken })
    });
    const result = await response.json();
    if (!response.ok) {
      throw new Error(result.error || 'Could not cancel this order.');
    }
    customerCancellationConfirmed = true;
    orderStatus.textContent = result.status;
    const updatedAt = new Date(result.lastUpdated);
    lastUpdated.textContent = Number.isNaN(updatedAt.getTime())
      ? 'Not available'
      : updatedAt.toLocaleString();
    trackingMessage.textContent = statusMessages[result.status];
    cancelButton.hidden = true;
  } catch (error) {
    console.error('Could not cancel order.', error);
    await refreshOrderStatus(true);
    trackingMessage.textContent = error.message || 'Could not cancel this order. Try again.';
  } finally {
    cancelling = false;
    cancelButton.disabled = false;
  }
};

if (!/^[a-f0-9]{64}$/.test(trackingToken)) {
  trackingMessage.textContent = 'This tracking link is incomplete. Use the private link from your order confirmation.';
  refreshButton.disabled = true;
  cancelButton.disabled = true;
} else {
  refreshButton.addEventListener('click', () => refreshOrderStatus());
  cancelButton.addEventListener('click', cancelOrder);
  refreshOrderStatus();
  window.setInterval(() => refreshOrderStatus(true), 30_000);
}
