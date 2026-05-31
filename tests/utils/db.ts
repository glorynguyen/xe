import { Page } from '@playwright/test';

export async function readIndexedDB(page: Page, dbName: string, storeName: string) {
  return await page.evaluate(
    async ({ dbName, storeName }) => {
      return new Promise((resolve, reject) => {
        const request = indexedDB.open(dbName);
        request.onerror = () => reject(`Error opening DB: ${request.error}`);
        request.onsuccess = (event) => {
          const db = (event.target as IDBOpenDBRequest).result;
          if (!db.objectStoreNames.contains(storeName)) {
            db.close();
            resolve([]);
            return;
          }
          const transaction = db.transaction([storeName], 'readonly');
          const store = transaction.objectStore(storeName);
          const getAllRequest = store.getAll();
          getAllRequest.onsuccess = () => {
            resolve(getAllRequest.result);
            db.close();
          };
          getAllRequest.onerror = () => {
            reject(`Error reading store: ${getAllRequest.error}`);
            db.close();
          };
        };
      });
    },
    { dbName, storeName },
  );
}

export async function clearIndexedDB(page: Page, dbName?: string) {
  await page.evaluate(async (name) => {
    const deleteDb = (dbName: string) => {
      return new Promise((resolve, reject) => {
        console.log(`Deleting database: ${dbName}`);
        const request = indexedDB.deleteDatabase(dbName);
        request.onsuccess = () => {
          console.log(`Deleted database: ${dbName}`);
          resolve(undefined);
        };
        request.onerror = () => {
          console.error(`Error deleting database ${dbName}:`, request.error);
          reject(request.error);
        };
        request.onblocked = () => {
          console.warn(`Database deletion blocked for ${dbName}`);
          // On blocked, we try to wait a bit or just resolve and hope for the best
          // In some cases, reloading the page or closing connections is needed
          resolve(undefined);
        };
      });
    };

    if (name) {
      await deleteDb(name);
    } else {
      // If no name provided, try to delete all known databases
      const databases = await indexedDB.databases();
      for (const db of databases) {
        if (db.name) {
          await deleteDb(db.name);
        }
      }
    }
  }, dbName);
}
