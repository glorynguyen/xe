describe('Data Consistency: Firebase vs IndexedDB', () => {
    const dbName = 'OilReminderDB';
    const vehicleData = {
        nickname: 'Consistency Test Car',
        model: 'Test Model X',
        year: '2024',
        oilChangeIntervalKm: '5000',
        oilChangeIntervalDays: '180'
    };

    beforeEach(() => {
        // Clear both DBs
        cy.clearIndexedDB(dbName);

        cy.visit('/', {
            onBeforeLoad: (win) => {
                win.localStorage.setItem('installPromptDismissed', 'permanent');
            }
        });
    });

    it.skip('should store compatible vehicle data in both Firebase and IndexedDB', () => {
        let indexedDBVehicle: any;
        let firebaseVehicle: any;

        // ---------------------------------------------------------
        // 1. Test IndexedDB Flow (Signed Out / Offline)
        // ---------------------------------------------------------
        cy.log('Testing IndexedDB Flow...');

        // Ensure we are signed out
        cy.logoutUser();
        cy.visit('/', {
            onBeforeLoad: (win) => {
                win.localStorage.setItem('installPromptDismissed', 'permanent');
            }
        });

        // Handle landing page
        cy.get('body').then(($body) => {
            if ($body.find('[data-testid="try-without-account-btn"]').length > 0) {
                cy.get('[data-testid="try-without-account-btn"]').click();
            }
        });

        // Wait for loading to finish
        cy.get('.loading-state').should('not.exist');

        // Check if we have vehicles instead of empty state
        cy.get('body').then($body => {
            if ($body.find('.empty-state').length === 0) {
                const bodyText = $body.text().substring(0, 500).replace(/\s+/g, ' ');
                throw new Error(`Expected .empty-state but not found. Body text: ${bodyText}`);
            }
        });

        // We expect empty state since DB was cleared
        cy.get('.empty-state').should('be.visible');
        cy.get('.empty-state button').contains('Add Vehicle').click();

        cy.get('input#nickname').type(vehicleData.nickname);
        cy.get('input#model').type(vehicleData.model);
        cy.get('input#year').type(vehicleData.year);
        cy.get('input#oil-change-km').clear().type(vehicleData.oilChangeIntervalKm);
        cy.get('input#oil-change-days').clear().type(vehicleData.oilChangeIntervalDays);
        cy.contains('button', 'Add Vehicle').click();

        // Verify UI
        cy.contains('.vehicle-card', vehicleData.nickname).should('be.visible');

        // Read from IndexedDB
        cy.readIndexedDB(dbName, 'vehicles').then((vehicles) => {
            expect(vehicles).to.have.length(1);
            indexedDBVehicle = vehicles[0];
            cy.log('IndexedDB Vehicle:', JSON.stringify(indexedDBVehicle));
        });

        // ---------------------------------------------------------
        // 2. Test Firebase Flow (Signed In)
        // ---------------------------------------------------------
        cy.log('Testing Firebase Flow...');

        // Create test user and sign in
        const email = `consistency_${Date.now()}@test.com`;
        const password = 'password123';
        cy.createTestUser(email, password);
        cy.signInTestUser(email, password);
        cy.visit('/', {
            onBeforeLoad: (win) => {
                win.localStorage.setItem('installPromptDismissed', 'permanent');
            }
        });

        // Wait for loading to finish
        cy.get('.loading-state').should('not.exist');

        // We expect empty state for new user
        cy.get('.empty-state').should('be.visible');
        cy.get('.empty-state button').contains('Add Vehicle').click();

        cy.get('input#nickname').type(vehicleData.nickname);
        cy.get('input#model').type(vehicleData.model);
        cy.get('input#year').type(vehicleData.year);
        cy.get('input#oil-change-km').clear().type(vehicleData.oilChangeIntervalKm);
        cy.get('input#oil-change-days').clear().type(vehicleData.oilChangeIntervalDays);
        cy.contains('button', 'Add Vehicle').click();

        // Verify UI
        cy.contains('.vehicle-card', vehicleData.nickname).should('be.visible');

        // Read from Firestore (via UI or API)
        // We use our custom command to get the user ID, then query Firestore
        cy.window().then((win) => {
            const keys = Object.keys(win.localStorage);
            const authKey = keys.find(k => k.startsWith('firebase:authUser'));
            const authUser = JSON.parse(win.localStorage.getItem(authKey!) || '{}');

            // Query Firestore directly via REST API (similar to getUserFromDatabase)
            cy.request({
                method: 'GET',
                url: `http://127.0.0.1:8081/v1/projects/demo-test-project/databases/(default)/documents/vehicles`,
            }).then((response) => {
                const documents = response.body.documents || [];
                const userVehicles = documents.filter((doc: any) =>
                    doc.fields.userId.stringValue === authUser.uid &&
                    doc.fields.nickname.stringValue === vehicleData.nickname
                );

                expect(userVehicles).to.have.length(1);
                const firestoreDoc = userVehicles[0].fields;

                // Convert Firestore format to plain object for comparison
                firebaseVehicle = {
                    nickname: firestoreDoc.nickname.stringValue,
                    model: firestoreDoc.model.stringValue,
                    year: parseInt(firestoreDoc.year.integerValue || firestoreDoc.year.stringValue),
                    oilChangeIntervalKm: parseInt(firestoreDoc.oilChangeIntervalKm.integerValue || firestoreDoc.oilChangeIntervalKm.stringValue),
                    oilChangeIntervalDays: parseInt(firestoreDoc.oilChangeIntervalDays.integerValue || firestoreDoc.oilChangeIntervalDays.stringValue),
                };

                cy.log('Firebase Vehicle:', JSON.stringify(firebaseVehicle));

                // ---------------------------------------------------------
                // 3. Compare Data Structures
                // ---------------------------------------------------------

                // Compare core fields
                expect(firebaseVehicle.nickname).to.equal(indexedDBVehicle.nickname);
                expect(firebaseVehicle.model).to.equal(indexedDBVehicle.model);
                expect(firebaseVehicle.year).to.equal(indexedDBVehicle.year);
                expect(firebaseVehicle.oilChangeIntervalKm).to.equal(indexedDBVehicle.oilChangeIntervalKm);
                expect(firebaseVehicle.oilChangeIntervalDays).to.equal(indexedDBVehicle.oilChangeIntervalDays);

                cy.log('✅ Data consistency verified!');
            });
        });
    });
});
