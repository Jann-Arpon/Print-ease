const orderList = document.querySelector('[data-admin-orders]');
const adminStatus = document.querySelector('[data-admin-status]');
const orderTabs = [...document.querySelectorAll('[data-order-tab]')];
const adminSectionTabs = [...document.querySelectorAll('[data-admin-section-tab]')];
const adminSectionPanels = [...document.querySelectorAll('[data-admin-section-panel]')];
const logoutButton = document.querySelector('[data-admin-logout]');
const inventoryList = document.querySelector('[data-inventory-items]');
const inventoryForm = document.querySelector('[data-inventory-form]');
const inventoryFormHeading = document.querySelector('[data-inventory-form-heading]');
const inventorySaveButton = document.querySelector('[data-inventory-save]');
const inventoryAddButton = document.querySelector('[data-inventory-add]');
const inventoryCancelButton = document.querySelector('[data-inventory-cancel]');
const inventoryCategories = document.querySelector('[data-inventory-categories]');
let activeOrderStatus = 'Pending';
let editingInventoryId = null;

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

const setInventoryFormDisabled = disabled => {
  [...inventoryForm.elements].forEach(element => {
    element.disabled = disabled;
  });
  inventoryAddButton.disabled = disabled;
};

const openInventoryForm = item => {
  editingInventoryId = item?.id || null;
  inventoryForm.reset();
  inventoryFormHeading.textContent = editingInventoryId ? 'Edit inventory item' : 'Add inventory item';
  inventorySaveButton.textContent = editingInventoryId ? 'Save changes' : 'Save item';
  inventoryForm.elements.namedItem('itemName').value = item?.itemName || '';
  inventoryForm.elements.namedItem('itemCategory').value = item?.itemCategory || '';
  inventoryForm.elements.namedItem('quantityInStock').value = item?.quantityInStock ?? '';
  inventoryForm.elements.namedItem('reorderLevel').value = item?.reorderLevel ?? '';
  inventoryForm.hidden = false;
  inventoryForm.elements.namedItem('itemName').focus();
};

const renderInventory = items => {
  inventoryList.replaceChildren();
  inventoryCategories.replaceChildren();
  [...new Set(items.map(item => item.itemCategory))].forEach(category => {
    const option = document.createElement('option');
    option.value = category;
    inventoryCategories.append(option);
  });

  if (!items.length) {
    const row = document.createElement('tr');
    const cell = createTextElement('td', 'admin-inventory-empty', 'No inventory items yet.');
    cell.colSpan = 6;
    row.append(cell);
    inventoryList.append(row);
    return;
  }

  items.forEach(item => {
    const row = document.createElement('tr');
    row.append(
      createTextElement('th', '', item.itemName),
      createTextElement('td', '', item.itemCategory)
    );

    const stockCell = document.createElement('td');
    const lowStock = item.quantityInStock <= item.reorderLevel;
    stockCell.append(
      createTextElement('span', '', item.quantityInStock.toLocaleString()),
      createTextElement(
        'span',
        lowStock ? 'admin-stock-status admin-stock-status--low' : 'admin-stock-status',
        lowStock ? 'Low stock' : 'In stock'
      )
    );
    row.append(
      stockCell,
      createTextElement('td', '', item.reorderLevel.toLocaleString())
    );

    const updatedAt = new Date(item.lastUpdated);
    row.append(createTextElement(
      'td',
      '',
      Number.isNaN(updatedAt.getTime()) ? 'Unknown' : updatedAt.toLocaleString()
    ));

    const actions = document.createElement('td');
    actions.className = 'admin-inventory-actions';
    const editButton = createTextElement('button', 'admin-secondary-button', 'Edit');
    editButton.type = 'button';
    editButton.addEventListener('click', () => openInventoryForm(item));
    const deleteButton = createTextElement('button', 'admin-inventory-delete', 'Remove');
    deleteButton.type = 'button';
    deleteButton.addEventListener('click', async () => {
      if (!window.confirm(`Permanently remove "${item.itemName}" from inventory?`)) {
        return;
      }
      deleteButton.disabled = true;
      adminStatus.textContent = `Removing ${item.itemName}...`;
      try {
        const response = await fetch(`/api/admin/inventory/${encodeURIComponent(item.id)}`, {
          method: 'DELETE'
        });
        const result = await response.json();
        if (response.status === 401) {
          window.location.href = 'login.html';
          return;
        }
        if (!response.ok) {
          throw new Error(result.error || 'Could not remove this inventory item.');
        }
        try {
          await loadInventory();
          adminStatus.textContent = `${item.itemName} was removed from inventory.`;
        } catch (error) {
          adminStatus.textContent = `Item removed, but the inventory could not be refreshed: ${error.message}`;
        }
      } catch (error) {
        adminStatus.textContent = error.message || 'Could not remove this inventory item.';
        deleteButton.disabled = false;
      }
    });
    actions.append(editButton, deleteButton);
    row.append(actions);
    inventoryList.append(row);
  });
};

const loadInventory = async () => {
  adminStatus.textContent = 'Loading inventory...';
  const response = await fetch('/api/admin/inventory');
  const result = await response.json();
  if (response.status === 401) {
    window.location.href = 'login.html';
    throw new Error('Your staff session has expired. Log in again.');
  }
  if (!response.ok) {
    throw new Error(result.error || 'Could not load inventory.');
  }
  renderInventory(result.items);
  adminStatus.textContent = `${result.items.length} inventory item(s).`;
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

  const nextProductionStage = {
    Queued: { status: 'Processing', label: 'Start production' },
    Processing: { status: 'Ready for Pickup', label: 'Mark ready for pickup' },
    'Ready for Pickup': { status: 'Completed', label: 'Mark completed' }
  }[order.status];
  if (nextProductionStage) {
    const stageButton = createTextElement('button', 'admin-stage-button', nextProductionStage.label);
    stageButton.type = 'button';
    stageButton.addEventListener('click', async () => {
      setActionsDisabled(true);
      adminStatus.textContent = `Updating ${order.orderNumber} to ${nextProductionStage.status}...`;
      try {
        const response = await fetch(`/api/admin/orders/${encodeURIComponent(order.id)}/status`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ status: nextProductionStage.status })
        });
        const result = await response.json();
        if (!response.ok) {
          throw new Error(result.error || 'Could not update this order.');
        }
        await loadOrders(activeOrderStatus);
        adminStatus.textContent = `${order.orderNumber} moved to ${result.status}.`;
      } catch (error) {
        adminStatus.textContent = error.message || 'Could not update this order.';
        setActionsDisabled(false);
      }
    });
    actions.append(stageButton);
    actionButtons.push(stageButton);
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
    Completed: 'completed',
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
        Completed: 'There are no completed orders.',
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

adminSectionTabs.forEach(tab => {
  tab.addEventListener('click', async () => {
    const section = tab.dataset.adminSectionTab;
    adminSectionTabs.forEach(sectionTab => {
      sectionTab.setAttribute('aria-selected', String(sectionTab === tab));
    });
    adminSectionPanels.forEach(panel => {
      panel.hidden = panel.dataset.adminSectionPanel !== section;
    });
    if (section === 'inventory') {
      try {
        await loadInventory();
      } catch (error) {
        console.error('Could not load inventory.', error);
        adminStatus.textContent = error.message || 'Could not load inventory. Try again.';
      }
    } else {
      await loadOrders(activeOrderStatus);
    }
  });
});

inventoryAddButton.addEventListener('click', () => openInventoryForm());
inventoryCancelButton.addEventListener('click', () => {
  inventoryForm.reset();
  inventoryForm.hidden = true;
  editingInventoryId = null;
});

inventoryForm.addEventListener('submit', async event => {
  event.preventDefault();
  if (!inventoryForm.reportValidity()) {
    return;
  }

  const formData = new FormData(inventoryForm);
  const item = {
    itemName: formData.get('itemName'),
    itemCategory: formData.get('itemCategory'),
    quantityInStock: Number(formData.get('quantityInStock')),
    reorderLevel: Number(formData.get('reorderLevel'))
  };
  const itemName = item.itemName;
  const isEditing = Boolean(editingInventoryId);
  const url = isEditing
    ? `/api/admin/inventory/${encodeURIComponent(editingInventoryId)}`
    : '/api/admin/inventory';
  setInventoryFormDisabled(true);
  adminStatus.textContent = isEditing ? 'Saving inventory changes...' : 'Adding inventory item...';

  try {
    const response = await fetch(url, {
      method: isEditing ? 'PUT' : 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(item)
    });
    const result = await response.json();
    if (response.status === 401) {
      window.location.href = 'login.html';
      return;
    }
    if (!response.ok) {
      throw new Error(result.error || 'Could not save this inventory item.');
    }

    inventoryForm.hidden = true;
    inventoryForm.reset();
    editingInventoryId = null;
    try {
      await loadInventory();
      adminStatus.textContent = isEditing
        ? `${itemName} was updated.`
        : `${itemName} was added to inventory.`;
    } catch (error) {
      adminStatus.textContent = `Item saved, but the inventory could not be refreshed: ${error.message}`;
    }
  } catch (error) {
    adminStatus.textContent = error.message || 'Could not save this inventory item.';
  } finally {
    setInventoryFormDisabled(false);
  }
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
