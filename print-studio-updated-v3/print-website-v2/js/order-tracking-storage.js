(() => {
  const storageKey = 'aljPrintOrderTracking';
  const isValidOrder = order => (
    order
    && typeof order.orderNumber === 'string'
    && /^PE-\d+$/.test(order.orderNumber)
    && typeof order.trackingToken === 'string'
    && /^[a-f0-9]{64}$/.test(order.trackingToken)
  );

  const getOrders = () => {
    const storedOrders = window.localStorage.getItem(storageKey);
    if (storedOrders === null) {
      return [];
    }

    let orders;
    try {
      orders = JSON.parse(storedOrders);
    } catch {
      throw new Error('Saved order links could not be read from this browser.');
    }
    if (!Array.isArray(orders) || !orders.every(isValidOrder)) {
      throw new Error('Saved order links are invalid. Clear them from this browser and try again.');
    }
    return orders;
  };

  const saveOrder = order => {
    if (!isValidOrder(order)) {
      throw new Error('The order tracking details were invalid and could not be saved.');
    }
    const orders = getOrders().filter(saved => saved.orderNumber !== order.orderNumber);
    orders.unshift({
      orderNumber: order.orderNumber,
      trackingToken: order.trackingToken
    });
    window.localStorage.setItem(storageKey, JSON.stringify(orders));
  };

  const removeOrder = orderNumber => {
    const orders = getOrders().filter(order => order.orderNumber !== orderNumber);
    window.localStorage.setItem(storageKey, JSON.stringify(orders));
  };

  window.PrintEaseOrderTracking = Object.freeze({
    getOrders,
    saveOrder,
    removeOrder
  });
})();
