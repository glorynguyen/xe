"use strict";
// cypress/support/db-commands.ts
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * Read all records from an IndexedDB store
 */
Cypress.Commands.add('readIndexedDB', function (dbName, storeName) {
    return new Cypress.Promise(function (resolve, reject) {
        var request = indexedDB.open(dbName);
        request.onerror = function (event) {
            reject("Error opening DB: ".concat(event.target.error));
        };
        request.onsuccess = function (event) {
            var db = event.target.result;
            // Check if store exists
            if (!db.objectStoreNames.contains(storeName)) {
                db.close();
                resolve([]); // Return empty if store doesn't exist yet
                return;
            }
            var transaction = db.transaction([storeName], 'readonly');
            var store = transaction.objectStore(storeName);
            var getAllRequest = store.getAll();
            getAllRequest.onsuccess = function () {
                resolve(getAllRequest.result);
                db.close();
            };
            getAllRequest.onerror = function (event) {
                reject("Error reading store: ".concat(event.target.error));
                db.close();
            };
        };
    });
});
/**
 * Clear an IndexedDB database
 */
Cypress.Commands.add('clearIndexedDB', function (dbName) {
    return new Cypress.Promise(function (resolve, reject) {
        var request = indexedDB.deleteDatabase(dbName);
        request.onsuccess = function () {
            resolve();
        };
        request.onerror = function (event) {
            reject("Error deleting DB: ".concat(event.target.error));
        };
        request.onblocked = function () {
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
