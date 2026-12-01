const orderList = document.querySelector('[data-admin-orders]');
const adminStatus = document.querySelector('[data-admin-status]');
const orderTabs = [...document.querySelectorAll('[data-order-tab]')];
const logoutButton = document.querySelector('[data-admin-logout]');
let activeOrderStatus = 'Pending';

const formatMoney = amount => new Intl.NumberFormat('en-PH', {
  style: 'currency',
  currency: 'PHP'
}).format(Number(amount));

const createTextElement = (tagName, className, text) => {
  const element = document.createElement(tagName);
  if (className) {
    element.className = className;
  }
  element.textContent = text;
  return element;
};

const renderOrder = order => {
  const card = document.createElement('article');
  card.className = 'admin-order-card';

  const heading = document.createElement('div');
  heading.className = 'admin-order-heading';
  heading.append(
    createTextElement('h2', '', order.orderNumber),
    createTextElement('span', 'admin-order-badge', order.status)
  );
  card.append(heading);

  const info = document.createElement('dl');
  info.className = 'admin-order-info';
  [
    ['Customer', order.customerName],
    ['Phone', order.customerPhone],
    ['Placed', new Date(order.date).toLocaleString()],
    ['Pickup', order.fulfillmentMethod],
    ['Payment', `${order.paymentMethod} · ${order.paymentStatus}`],
    ['Estimated total', formatMoney(order.totalAmount)]
  ].forEach(([label, value]) => {
    const row = document.createElement('div');
    row.append(
      createTextElement('dt', '', label),
      createTextElement('dd', '', value)
    );
    info.append(row);
  });
  if (order.queuePosition) {
    const row = document.createElement('div');
    row.append(
      createTextElement('dt', '', 'Queue position'),
      createTextElement('dd', '', String(order.queuePosition))
    );
    info.append(row);
  }
  card.append(info);
  card.append(createTextElement('h3', 'admin-items-title', 'Items'));

  order.items.forEach(item => {
    const itemSection = document.createElement('section');
    itemSection.className = 'admin-order-item';
    itemSection.append(
      createTextElement('h4', '', item.productName),
      createTextElement('p', '', `Quantity: ${item.quantity} · ${formatMoney(item.subtotal)}`)
    );
    if (item.summary.length) {
      const summary = document.createElement('dl');
      summary.className = 'admin-item-summary';
      item.summary.forEach(detail => {
        const row = document.createElement('div');
        row.append(
          createTextElement('dt', '', detail.label),
          createTextElement('dd', '', detail.value)
        );
        summary.append(row);
      });
      itemSection.append(summary);
    }
    if (item.file?.url) {
      const fileLink = document.createElement('a');
      fileLink.href = item.file.url;
      fileLink.target = '_blank';
      fileLink.rel = 'noopener noreferrer';
      fileLink.textContent = `Open design file: ${item.file.name}`;
      itemSection.append(fileLink);
    }
    card.append(itemSection);
  });

  const actions = document.createElement('div');
  actions.className = 'admin-order-actions';
  const actionButtons = [];
  const setActionsDisabled = disabled => {
    actionButtons.forEach(button => {
      button.disabled = disabled;
    });
  };

  if (order.status === 'Pending') {
    const acceptButton = createTextElement('button', 'admin-accept-button', 'Accept and add to queue');
    acceptButton.type = 'button';
    acceptButton.addEventListener('click', async () => {
      setActionsDisabled(true);
      adminStatus.textContent = `Adding ${order.orderNumber} to the production queue...`;
      try {
        const response = await fetch(`/api/admin/orders/${encodeURIComponent(order.id)}/accept`, {
          method: 'POST'
        });
        const result = await response.json();
        if (!response.ok) {
          throw new Error(result.error || 'Could not accept this order.');
        }
        await loadOrders(activeOrderStatus);
        adminStatus.textContent = `${order.orderNumber} accepted and added at queue position ${result.queuePosition}.`;
      } catch (error) {
        adminStatus.textContent = error.message || 'Could not accept this order.';
        setActionsDisabled(false);
      }
    });
    actions.append(acceptButton);
    actionButtons.push(acceptButton);

    const rejectButton = createTextElement('button', 'admin-reject-button', 'Reject order');
    rejectButton.type = 'button';
    rejectButton.addEventListener('click', async () => {
      if (!window.confirm(`Reject ${order.orderNumber}? The order will remain in the database as Rejected.`)) {
        return;
      }
      setActionsDisabled(true);
      adminStatus.textContent = `Rejecting ${order.orderNumber}...`;
      try {
        const response = await fetch(`/api/admin/orders/${encodeURIComponent(order.id)}/reject`, {
          method: 'POST'
        });
        const result = await response.json();
        if (!response.ok) {
          throw new Error(result.error || 'Could not reject this order.');
        }
        await loadOrders(activeOrderStatus);
        adminStatus.textContent = `${order.orderNumber} rejected and retained for records.`;
      } catch (error) {
        adminStatus.textContent = error.message || 'Could not reject this order.';
        setActionsDisabled(false);
      }
    });
    actions.append(rejectButton);
    actionButtons.push(rejectButton);
  }

  const deleteButton = createTextElement('button', 'admin-delete-button', 'Delete permanently');
  deleteButton.type = 'button';
  deleteButton.addEventListener('click', async () => {
    if (!window.confirm(
      `Permanently delete ${order.orderNumber} and its order, payment, queue, item, file, and guest customer records? This cannot be undone.`
    )) {
      return;
    }
    setActionsDisabled(true);
    adminStatus.textContent = `Deleting ${order.orderNumber}...`;
    try {
      const response = await fetch(`/api/admin/orders/${encodeURIComponent(order.id)}`, {
        method: 'DELETE'
      });
      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.error || 'Could not delete this order.');
      }
      await loadOrders(activeOrderStatus);
      adminStatus.textContent = result.cloudinaryCleanupFailed
        ? `${order.orderNumber} was deleted from MongoDB, but ${result.cloudinaryCleanupFailed} Cloudinary file(s) could not be deleted.`
        : `${order.orderNumber} and its related records were permanently deleted.`;
    } catch (error) {
      adminStatus.textContent = error.message || 'Could not delete this order.';
      setActionsDisabled(false);
    }
  });
  actions.append(deleteButton);
  actionButtons.push(deleteButton);
  card.append(actions);

  return card;
};

const loadOrders = async status => {
  activeOrderStatus = status;
  orderTabs.forEach(tab => {
    tab.setAttribute('aria-selected', String(tab.dataset.orderTab === status));
  });
  orderList.replaceChildren();
  const statusLabel = {
    Pending: 'pending review',
    Queued: 'the production queue',
    Rejected: 'rejected'
  }[status];
  adminStatus.textContent = `Loading orders in ${statusLabel}...`;

  try {
    const response = await fetch(`/api/admin/orders?status=${encodeURIComponent(status)}`);
    const result = await response.json();
    if (response.status === 401) {
      window.location.href = 'login.html';
      return;
    }
    if (!response.ok) {
      throw new Error(result.error || 'Could not load orders.');
    }

    if (!result.orders.length) {
      adminStatus.textContent = {
        Pending: 'There are no orders waiting for review.',
        Queued: 'The production queue is empty.',
        Rejected: 'There are no rejected orders.'
      }[status];
      return;
    }
    result.orders.forEach(order => orderList.append(renderOrder(order)));
    adminStatus.textContent = `${result.orders.length} ${status.toLowerCase()} order(s).`;
  } catch (error) {
    console.error('Could not load admin orders.', error);
    adminStatus.textContent = error.message || 'Could not load orders. Try again.';
  }
};

const initializeAdmin = async () => {
  try {
    const response = await fetch('/api/admin/session');
    const result = await response.json();
    if (!result.authenticated) {
      window.location.href = 'login.html';
      return;
    }
    await loadOrders(activeOrderStatus);
  } catch (error) {
    console.error('Could not verify the staff session.', error);
    adminStatus.textContent = 'Could not contact the backend. Start the server and try again.';
  }
};

orderTabs.forEach(tab => {
  tab.addEventListener('click', () => loadOrders(tab.dataset.orderTab));
});

logoutButton.addEventListener('click', async () => {
  logoutButton.disabled = true;
  try {
    const response = await fetch('/api/admin/logout', { method: 'POST' });
    if (!response.ok) {
      throw new Error('Could not log out.');
    }
    window.location.href = 'login.html';
  } catch (error) {
    adminStatus.textContent = error.message || 'Could not log out.';
    logoutButton.disabled = false;
  }
});

initializeAdmin();
