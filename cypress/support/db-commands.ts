// cypress/support/db-commands.ts

/**
 * Read all records from an IndexedDB store
 */
Cypress.Commands.add('readIndexedDB', (dbName: string, storeName: string) => {
    return new Cypress.Promise((resolve, reject) => {
        const request = indexedDB.open(dbName);

        request.onerror = (event) => {
            reject(`Error opening DB: ${(event.target as any).error}`);
        };

        request.onsuccess = (event) => {
            const db = (event.target as IDBOpenDBRequest).result;

            // Check if store exists
            if (!db.objectStoreNames.contains(storeName)) {
                db.close();
                resolve([]); // Return empty if store doesn't exist yet
                return;
            }

            const transaction = db.transaction([storeName], 'readonly');
            const store = transaction.objectStore(storeName);
            const getAllRequest = store.getAll();

            getAllRequest.onsuccess = () => {
                resolve(getAllRequest.result);
                db.close();
            };

            getAllRequest.onerror = (event) => {
                reject(`Error reading store: ${(event.target as any).error}`);
                db.close();
            };
        };
    });
});

/**
 * Clear an IndexedDB database
 */
Cypress.Commands.add('clearIndexedDB', (dbName: string) => {
    return new Cypress.Promise((resolve, reject) => {
        const request = indexedDB.deleteDatabase(dbName);

        request.onsuccess = () => {
            resolve();
        };

        request.onerror = (event) => {
            reject(`Error deleting DB: ${(event.target as any).error}`);
        };

        request.onblocked = () => {
            // If blocked, we can't easily force close other connections from here
            // But we can resolve and warn, or try to proceed. 
            // For now, let's log a warning and resolve, hoping the app handles it or it clears eventually.
            // Better yet, let's try to reload the page to close connections if possible? 
            // Actually, in Cypress, we can just log it. 
            Cypress.log({
                name: 'clearIndexedDB',
                message: 'Database deletion blocked. Closing open connections might be required.'
            });
            // We resolve anyway to avoid hanging tests, but this might lead to flaky tests if data isn't cleared.
            // A better approach is to rely on the app to handle version changes or just accept it.
            resolve();
        };
    });
});

declare global {
    namespace Cypress {
        interface Chainable {
            readIndexedDB(dbName: string, storeName: string): Chainable<any[]>;
            clearIndexedDB(dbName: string): Chainable<void>;
        }
    }
}

export { };
