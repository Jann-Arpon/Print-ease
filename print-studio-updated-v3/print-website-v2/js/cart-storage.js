const cartDatabaseName = 'aljPrintEaseCart';
const cartStoreName = 'items';
const buyNowStoreName = 'buy-now';

const openCartDatabase = () => new Promise((resolve, reject) => {
  const request = window.indexedDB.open(cartDatabaseName, 2);

  request.onupgradeneeded = () => {
    const database = request.result;
    if (!database.objectStoreNames.contains(cartStoreName)) {
      database.createObjectStore(cartStoreName, { keyPath: 'id' });
    }
    if (!database.objectStoreNames.contains(buyNowStoreName)) {
      database.createObjectStore(buyNowStoreName, { keyPath: 'id' });
    }
  };
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error || new Error('Could not open the local cart.'));
});

const runCartTransaction = async (mode, operation, storeName = cartStoreName) => {
  const database = await openCartDatabase();

  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, mode);
    let result;

    transaction.oncomplete = () => {
      database.close();
      resolve(result);
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error || new Error('Could not update the local cart.'));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error || new Error('The local cart update was interrupted.'));
    };

    const request = operation(transaction.objectStore(storeName));
    if (request) {
      request.onsuccess = () => {
        result = request.result;
      };
      request.onerror = () => {
        reject(request.error || new Error('Could not access the local cart.'));
      };
    }
  });
};

const createCartItemId = () => {
  if (window.crypto.randomUUID) {
    return window.crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
};

const createStoredItem = item => ({
  ...item,
  id: createCartItemId(),
  addedAt: new Date().toISOString()
});

const prepareFileForUpload = async file => {
  const bytes = await file.blob.arrayBuffer();
  return new Blob([bytes], { type: file.type || 'application/octet-stream' });
};

window.PrintEaseCart = Object.freeze({
  prepareFileForUpload,
  addItem(item) {
    const storedItem = createStoredItem(item);
    return runCartTransaction('readwrite', store => store.add(storedItem)).then(() => storedItem);
  },
  getItems() {
    return runCartTransaction('readonly', store => store.getAll());
  },
  removeItem(id) {
    return runCartTransaction('readwrite', store => store.delete(id));
  },
  clear() {
    return runCartTransaction('readwrite', store => store.clear());
  },
  saveBuyNow(item) {
    const storedItem = createStoredItem(item);
    return runCartTransaction('readwrite', store => store.add(storedItem), buyNowStoreName)
      .then(() => storedItem);
  },
  getBuyNow(id) {
    return runCartTransaction('readonly', store => store.get(id), buyNowStoreName);
  },
  clearBuyNow(id) {
    return runCartTransaction('readwrite', store => store.delete(id), buyNowStoreName);
  }
});
