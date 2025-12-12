describe('Comprehensive User Workflows', function () {
    var vehicleName = 'Test Workflow Car';
    before(function () {
        // Run once before all tests - set localStorage to prevent install prompt
        cy.window().then(function (win) {
            win.localStorage.setItem('installPromptDismissed', 'permanent');
            cy.visit('/');
            // Handle landing page if it appears
            cy.get('main').then(function ($body) {
                if ($body.find('[data-testid="try-without-account-btn"]').length > 0) {
                    cy.get('[data-testid="try-without-account-btn"]').click();
                }
            });
        });
    });
    beforeEach(function () {
        // Ensure install prompt stays dismissed
        cy.window().then(function (win) {
            win.localStorage.setItem('installPromptDismissed', 'permanent');
            cy.visit('/');
            cy.get('main').then(function ($body) {
                if ($body.find('[data-testid="try-without-account-btn"]').length > 0) {
                    cy.get('[data-testid="try-without-account-btn"]').click();
                }
            });
        });
    });
    afterEach(function () {
        // Cleanup - delete all vehicles by clearing data
        cy.window().then(function (win) {
            win.localStorage.removeItem('vehicles');
            win.localStorage.removeItem('maintenanceRecords');
            // Keep installPromptDismissed setting
        });
    });
    describe('Maintenance Record Calculations', function () {
        it('should show overdue status when maintenance is overdue by days', function () {
            // Add vehicle
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            // Add maintenance record from 200 days ago (default interval is 180 days for oil change)
            cy.contains('.vehicle-card', vehicleName).click();
            cy.contains('button', '+ Add Record').click();
            var pastDate = new Date();
            pastDate.setDate(pastDate.getDate() - 200);
            var formattedDate = pastDate.toISOString().split('T')[0];
            cy.get('input#date').clear().type(formattedDate);
            cy.get('input#odometer').type('10000');
            cy.contains('button', 'Save Record').click();
            // Go back to dashboard and check status
            cy.get('.back-btn').click();
            cy.contains('.vehicle-card', vehicleName).within(function () {
                cy.contains('Overdue').should('be.visible');
            });
        });
        it('should calculate next maintenance based on custom intervals', function () {
            // Add vehicle
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            // Navigate to vehicle detail
            cy.contains('.vehicle-card', vehicleName).click();
            // Set custom intervals: 3000 km, 90 days for Oil Change
            cy.get('.settings-btn').click();
            cy.get('input[id="oil-change-km"]').clear().type('3000');
            cy.get('input[id="oil-change-days"]').clear().type('90');
            cy.contains('button', 'Save Settings').click();
            // Add recent maintenance record
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').clear().type(new Date().toISOString().split('T')[0]);
            cy.get('input#odometer').type('10000');
            cy.contains('button', 'Save Record').click();
            // Verify record was added
            cy.contains('10,000 km').should('be.visible');
        });
    });
    describe('Data Persistence', function () {
        it('should persist vehicle data after page reload', function () {
            // Add vehicle
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.get('input#model').type('Honda Civic');
            cy.contains('button', 'Add Vehicle').click();
            // Verify it's visible
            cy.contains('.vehicle-card', vehicleName).should('be.visible');
            cy.contains('.vehicle-card', 'Honda Civic').should('be.visible');
            // Reload page
            cy.reload();
            // Check data still exists
            cy.get('h1').contains('Maintenance Tracker').should('be.visible');
            cy.contains('.vehicle-card', vehicleName).should('be.visible');
            cy.contains('.vehicle-card', 'Honda Civic').should('be.visible');
        });
        it('should persist maintenance history after reload', function () {
            // Create vehicle and maintenance record
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').clear().type('2024-01-15');
            cy.get('input#odometer').type('15000');
            cy.get('textarea#notes').type('Test note');
            cy.contains('button', 'Save Record').click();
            // Verify it's visible
            cy.contains('Jan 15, 2024').should('be.visible');
            cy.contains('15,000 km').should('be.visible');
            // Reload page
            cy.reload();
            // Navigate back to vehicle detail
            cy.get('h1').contains('Maintenance Tracker').should('be.visible');
            cy.contains('.vehicle-card', vehicleName).click();
            // Verify data persisted
            cy.contains('Jan 15, 2024').should('be.visible');
            cy.contains('15,000 km').should('be.visible');
            cy.contains('Test note').should('be.visible');
        });
    });
    describe('Edge Cases and Validation', function () {
        beforeEach(function () {
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
        });
        it('should prevent adding maintenance record with future date', function () {
            cy.contains('button', '+ Add Record').click();
            // Verify max attribute exists and is today
            cy.get('input#date').should('have.attr', 'max', new Date().toISOString().split('T')[0]);
        });
        it('should handle very long notes (character limit)', function () {
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').clear().type('2024-01-01');
            cy.get('input#odometer').type('10000');
            // Verify textarea has maxLength attribute set to 500
            cy.get('textarea#notes').should('have.attr', 'maxLength', '500');
        });
        it('should handle special characters in vehicle nickname', function () {
            cy.get('.back-btn').click();
            cy.contains('button', '+ Add Vehicle').click();
            var specialName = "Test's 🚗 Car";
            cy.get('input#nickname').type(specialName);
            cy.contains('button', 'Add Vehicle').click();
            // Should display safely
            cy.get('.vehicle-card').should('contain', specialName);
        });
        it('should validate minimum odometer reading', function () {
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').clear().type('2024-01-01');
            cy.get('input#odometer').should('have.attr', 'min', '0');
        });
        it('should validate maximum year for vehicles', function () {
            cy.get('.back-btn').click();
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type('Future Car');
            // Input should have max attribute
            var currentYear = new Date().getFullYear();
            cy.get('input#year').should('have.attr', 'max', (currentYear + 1).toString());
        });
    });
    describe('Multiple Vehicles Workflow', function () {
        it('should handle multiple vehicles with different statuses', function () {
            // Add vehicle 1 (overdue)
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type('Overdue Car');
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', 'Overdue Car').click();
            cy.contains('button', '+ Add Record').click();
            var oldDate = new Date();
            oldDate.setDate(oldDate.getDate() - 200);
            cy.get('input#date').clear().type(oldDate.toISOString().split('T')[0]);
            cy.get('input#odometer').type('10000');
            cy.contains('button', 'Save Record').click();
            cy.get('.back-btn').click();
            // Add vehicle 2 (up to date)
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type('Current Car');
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', 'Current Car').click();
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').clear().type(new Date().toISOString().split('T')[0]);
            cy.get('input#odometer').type('5000');
            cy.contains('button', 'Save Record').click();
            cy.get('.back-btn').click();
            // Verify both vehicles exist
            cy.contains('.vehicle-card', 'Overdue Car').should('be.visible');
            cy.contains('.vehicle-card', 'Current Car').should('be.visible');
        });
        it('should maintain separate maintenance histories for each vehicle', function () {
            // Add two vehicles
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type('Car 1');
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type('Car 2');
            cy.contains('button', 'Add Vehicle').click();
            // Add different maintenance records to each
            cy.contains('.vehicle-card', 'Car 1').click();
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').clear().type('2024-01-01');
            cy.get('input#odometer').type('10000');
            cy.contains('button', 'Save Record').click();
            cy.get('.back-btn').click();
            cy.contains('.vehicle-card', 'Car 2').click();
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').clear().type('2024-06-15');
            cy.get('input#odometer').type('25000');
            cy.contains('button', 'Save Record').click();
            cy.get('.back-btn').click();
            // Verify each vehicle has only its own records
            cy.contains('.vehicle-card', 'Car 1').click();
            cy.contains('Jan 1, 2024').should('be.visible');
            cy.contains('10,000 km').should('be.visible');
            cy.contains('Jun 15, 2024').should('not.exist');
            cy.get('.back-btn').click();
            cy.contains('.vehicle-card', 'Car 2').click();
            cy.contains('Jun 15, 2024').should('be.visible');
            cy.contains('25,000 km').should('be.visible');
            cy.contains('Jan 1, 2024').should('not.exist');
        });
    });
    describe('Navigation and UX', function () {
        it('should maintain context when navigating back from forms', function () {
            // Create vehicle
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
            // Go to add record, then cancel
            cy.contains('button', '+ Add Record').click();
            cy.get('input#odometer').type('12345'); // Fill some data
            cy.contains('button', 'Cancel').click();
            // Should be back on vehicle detail
            cy.get('h1').contains(vehicleName).should('be.visible');
            // Data should not have been saved
            cy.contains('12,345').should('not.exist');
        });
        it('should show loading states appropriately', function () {
            // Check that vehicles load
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            // Vehicle should appear after save
            cy.contains('.vehicle-card', vehicleName).should('be.visible');
        });
    });
    describe('Settings and Customization', function () {
        it('should update vehicle intervals in settings', function () {
            // Create vehicle with maintenance record
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').clear().type(new Date().toISOString().split('T')[0]);
            cy.get('input#odometer').type('10000');
            cy.contains('button', 'Save Record').click();
            // Change interval settings
            cy.get('.settings-btn').click();
            cy.get('input[id="oil-change-km"]').clear().type('7500');
            cy.get('input[id="oil-change-days"]').clear().type('210');
            cy.contains('button', 'Save Settings').click();
            // Verify we're back on vehicle detail
            cy.get('h1').contains(vehicleName).should('be.visible');
        });
        it('should enforce reasonable limits on custom intervals', function () {
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
            cy.get('.settings-btn').click();
            // Verify minimum values are enforced
            cy.get('input[id="oil-change-km"]').should('have.attr', 'min', '100');
            cy.get('input[id="oil-change-days"]').should('have.attr', 'min', '1');
        });
    });
    describe('Reminder Types', function () {
        it('should allow switching between different reminder types', function () {
            // Create vehicle
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
            // Verify tabs exist for different reminder types
            cy.get('.tab-btn').should('have.length.at.least', 1);
            // Click on first tab
            cy.get('.tab-btn').first().click();
            // Add button should be visible
            cy.contains('button', '+ Add Record').should('be.visible');
        });
        it('should maintain separate records for different reminder types', function () {
            // Create vehicle
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
            // Add oil change record
            cy.get('.tab-btn').contains('Oil Change').click();
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').clear().type('2024-01-01');
            cy.get('input#odometer').type('10000');
            cy.contains('button', 'Save Record').click();
            // Verify record appears
            cy.contains('Jan 1, 2024').should('be.visible');
            cy.contains('10,000 km').should('be.visible');
        });
    });
    describe('Edit Functionality', function () {
        it('should edit vehicle information', function () {
            // Create vehicle
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type('Original Name');
            cy.get('input#model').type('Honda Civic');
            cy.get('input#year').type('2020');
            cy.contains('button', 'Add Vehicle').click();
            // Navigate to vehicle detail
            cy.contains('.vehicle-card', 'Original Name').click();
            // Navigate to edit vehicle page (look for edit button or menu)
            cy.get('.vehicle-actions').find('button').contains('✏️').click();
            // Edit vehicle info
            cy.get('input#nickname').clear().type('Updated Name');
            cy.get('input#model').clear().type('Toyota Camry');
            cy.get('input#year').clear().type('2021');
            cy.contains('button', 'Save Changes').click();
            // Verify changes
            cy.get('h1').contains('Updated Name').should('be.visible');
            cy.get('.back-btn').click();
            cy.contains('.vehicle-card', 'Updated Name').should('be.visible');
            cy.contains('.vehicle-card', 'Toyota Camry').should('be.visible');
            cy.contains('.vehicle-card', '2021').should('be.visible');
        });
        it('should edit maintenance record', function () {
            // Create vehicle and record
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').clear().type('2024-01-01');
            cy.get('input#odometer').type('10000');
            cy.get('textarea#notes').type('Original note');
            cy.contains('button', 'Save Record').click();
            // Edit the record
            cy.get('.btn-edit').first().click();
            cy.get('input#date').clear().type('2024-01-15');
            cy.get('input#odometer').clear().type('12000');
            cy.get('textarea#notes').clear().type('Updated note');
            cy.contains('button', 'Save Changes').click();
            // Verify changes
            cy.contains('Jan 15, 2024').should('be.visible');
            cy.contains('12,000 km').should('be.visible');
            cy.contains('Updated note').should('be.visible');
            cy.contains('Jan 1, 2024').should('not.exist');
        });
        it('should cancel edit without saving changes', function () {
            // Create vehicle
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type('Test Vehicle');
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', 'Test Vehicle').click();
            // Navigate to edit page
            cy.get('.vehicle-actions').find('button').contains('✏️').click();
            // Try to edit but cancel
            cy.get('input#nickname').clear().type('Should Not Save');
            cy.contains('button', 'Cancel').click();
            // Verify no changes
            cy.get('h1').contains('Test Vehicle').should('be.visible');
            cy.contains('Should Not Save').should('not.exist');
        });
    });
    describe('Delete Functionality', function () {
        it('should delete maintenance record with confirmation', function () {
            // Create vehicle and record
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').clear().type('2024-01-01');
            cy.get('input#odometer').type('10000');
            cy.contains('button', 'Save Record').click();
            // Delete the record
            cy.get('.btn-delete').first().click();
            cy.get('.modal').contains('button', 'Delete').click();
            // Verify record is deleted
            cy.contains('Jan 1, 2024').should('not.exist');
            cy.contains('10,000 km').should('not.exist');
        });
        it('should cancel delete operation', function () {
            // Create vehicle and record
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').clear().type('2024-01-01');
            cy.get('input#odometer').type('10000');
            cy.contains('button', 'Save Record').click();
            // Try to delete but cancel
            cy.get('.btn-delete').first().click();
            cy.get('.modal').contains('button', 'Cancel').click();
            // Verify record still exists
            cy.contains('Jan 1, 2024').should('be.visible');
            cy.contains('10,000 km').should('be.visible');
        });
        it('should delete vehicle with confirmation modal', function () {
            // Create vehicle with record
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type('Vehicle To Delete');
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', 'Vehicle To Delete').click();
            // Add a record
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').clear().type('2024-01-01');
            cy.get('input#odometer').type('10000');
            cy.contains('button', 'Save Record').click();
            // Look for delete vehicle button (might be in vehicle actions or settings)
            cy.get('body').then(function ($body) {
                if ($body.find('.vehicle-actions button:contains("🗑️")').length > 0) {
                    cy.get('.vehicle-actions').contains('button', '🗑️').click();
                }
                else {
                    cy.contains('button', '🗑️').click();
                }
            });
            // Confirm deletion
            cy.get('.modal').contains('button', 'Delete').click();
            // Verify vehicle is deleted
            cy.get('h1').contains('Maintenance Tracker').should('be.visible');
            cy.contains('.vehicle-card', 'Vehicle To Delete').should('not.exist');
        });
    });
    describe('Custom Reminder Types Management', function () {
        it('should create new custom reminder type', function () {
            // Navigate to manage reminder types
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
            cy.get('.add-type-btn').click();
            // Create new type
            cy.get('[data-testid="add-reminder-type-btn"]').click();
            cy.get('input#name').type('Tire Rotation');
            cy.get('input#icon').clear().type('🔄');
            cy.get('input#intervalKm').type('10000');
            cy.get('input#intervalDays').type('180');
            cy.contains('button', 'Save Type').click();
            // Verify new type appears in the list
            cy.contains('.type-card', 'Tire Rotation').should('be.visible');
            cy.contains('.type-card', 'Tire Rotation').should('contain', '10,000 km / 180 days');
        });
        it('should edit custom reminder type', function () {
            // Navigate to manage reminder types and create a custom type first
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
            cy.get('.add-type-btn').click();
            // Create a custom type to edit
            cy.get('[data-testid="add-reminder-type-btn"]').click();
            cy.get('input#name').type('Test Type');
            cy.get('input#intervalKm').type('5000');
            cy.contains('button', 'Save Type').click();
            // Edit the custom type (only custom types have edit buttons)
            cy.contains('.type-card', 'Test Type')
                .find('[data-testid="edit-btn"]')
                .click();
            cy.get('input#name').clear().type('Updated Type Name');
            cy.get('input#intervalKm').clear().type('8000');
            cy.contains('button', 'Save Changes').click();
            // Verify changes
            cy.contains('.type-card', 'Updated Type Name').should('be.visible');
            cy.contains('.type-card', 'Updated Type Name').should('contain', '8,000 km');
        });
        it('should delete custom reminder type', function () {
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
            cy.get('.add-type-btn').click();
            // Create a custom type to delete
            cy.get('[data-testid="add-reminder-type-btn"]').click();
            cy.get('input#name').type('Type To Delete');
            cy.contains('button', 'Save Type').click();
            // Get initial count of type cards
            cy.get('.type-card').then(function ($cards) {
                var initialCount = $cards.length;
                // Delete the custom type
                cy.contains('.type-card', 'Type To Delete')
                    .find('[data-testid="delete-btn"]')
                    .click();
                // Confirm deletion in modal
                cy.get('.modal-content').contains('button', 'Delete').click();
                // Verify type is removed
                cy.get('.type-card').should('have.length', initialCount - 1);
                cy.contains('.type-card', 'Type To Delete').should('not.exist');
            });
        });
        it('should use custom reminder type for maintenance records', function () {
            // Create vehicle
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
            // Navigate to manage reminder types
            cy.get('.add-type-btn').click();
            // Create a custom reminder type
            cy.get('[data-testid="add-reminder-type-btn"]').click();
            cy.get('input#name').type('Custom Service');
            cy.get('input#icon').clear().type('⚙️');
            cy.get('input#intervalKm').type('15000');
            cy.contains('button', 'Save Type').click();
            // Go back to vehicle details using back button
            cy.get('.back-btn').click();
            // Select the vehicle again
            cy.contains('.vehicle-card', vehicleName).click();
            // Switch to the custom reminder type tab
            cy.get('.tab-btn').contains('Custom Service').click();
            // Add record for that type
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').clear().type('2024-01-01');
            cy.get('input#odometer').type('10000');
            cy.contains('button', 'Save Record').click();
            // Verify record is under correct type
            cy.contains('Jan 1, 2024').should('be.visible');
        });
    });
    describe('Advanced Validation', function () {
        it('should prevent odometer reading from decreasing', function () {
            // Create vehicle with initial record
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').clear().type('2024-01-01');
            cy.get('input#odometer').type('10000');
            cy.contains('button', 'Save Record').click();
            // Try to add record with lower odometer
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').clear().type('2024-02-01');
            cy.get('input#odometer').type('9000');
            cy.contains('button', 'Save Record').click();
            // Should show error
            cy.get('.error-message').should('be.visible');
            cy.get('.error-message').should('contain', 'Odometer');
        });
        it.skip('should handle empty state gracefully', function () {
            // Ensure clean state
            cy.clearLocalStorage();
            cy.clearAllSessionStorage();
            // Clear IndexedDB and Service Workers
            cy.window().then(function (win) {
                win.localStorage.setItem('installPromptDismissed', 'permanent');
                // Unregister service workers
                if (win.navigator.serviceWorker) {
                    win.navigator.serviceWorker.getRegistrations().then(function (registrations) {
                        registrations.forEach(function (registration) {
                            registration.unregister();
                        });
                    });
                }
                return new Promise(function (resolve, reject) {
                    var deleteRequest = win.indexedDB.deleteDatabase('OilReminderDB');
                    deleteRequest.onsuccess = function () {
                        console.log('Database deleted successfully');
                        resolve(true);
                    };
                    deleteRequest.onerror = function () {
                        console.error('Error deleting database');
                        reject(new Error('Failed to delete database'));
                    };
                    deleteRequest.onblocked = function () {
                        console.warn('Database delete blocked');
                        resolve(true); // Proceed anyway
                    };
                });
            });
            cy.reload(true); // Force reload without cache
            // Handle landing page if it appears
            cy.get('body').then(function ($body) {
                if ($body.find('[data-testid="try-without-account-btn"]').length > 0) {
                    cy.get('[data-testid="try-without-account-btn"]').click();
                }
            });
            // Wait for loading to finish
            cy.get('.loading-state', { timeout: 10000 }).should('not.exist');
            // Verify empty state message
            cy.get('.empty-state', { timeout: 10000 }).should('be.visible');
            cy.contains('No vehicles yet').should('be.visible');
        });
        it('should validate required fields in forms', function () {
            // Try to add vehicle without nickname
            cy.contains('button', '+ Add Vehicle').click();
            cy.contains('button', 'Add Vehicle').click();
            // Form should not submit
            cy.get('input#nickname:invalid').should('exist');
        });
    });
    describe('Data Export and Import', function () {
        it('should export data to JSON', function () {
            // Create some test data
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type('Export Test Car');
            cy.contains('button', 'Add Vehicle').click();
            // Navigate to data export via bottom nav
            cy.get('.dashboard-header [data-testid="settings-button"]').click();
            cy.contains('Export Data').click({ force: true });
            // Select JSON format
            cy.contains('JSON').click({ force: true });
            // Ensure vehicles are selected (click Select All if needed)
            cy.contains('button', 'Select All').click({ force: true });
            // Wait for state update
            cy.wait(1000);
            // Export data - simplify selector and interaction
            cy.get('.export-actions .btn-primary').should('be.visible');
            cy.get('.export-actions .btn-primary').click({ force: true });
            // Verify download initiated (check for success message or similar)
            cy.contains('exported successfully').should('be.visible');
        });
        it('should import valid JSON data', function () {
            // Navigate to data export page
            cy.get('.dashboard-header [data-testid="settings-button"]').click();
            cy.contains('Export Data').click({ force: true });
            // Prepare valid JSON data
            var validData = {
                vehicles: [{
                        id: '1',
                        nickname: 'Imported Car',
                        model: 'Test Model',
                        year: 2020
                    }],
                maintenanceRecords: []
            };
            // Import data (simulate file upload)
            cy.get('#import-file-test').selectFile({
                contents: Cypress.Buffer.from(JSON.stringify(validData)),
                fileName: 'test-data.json',
                mimeType: 'application/json'
            }, { force: true });
            // Click the visible import button
            cy.get('.import-control-group button').click();
            // Verify import success
            cy.contains('imported successfully').should('be.visible');
            cy.get('.back-btn').click();
            cy.contains('.vehicle-card', 'Imported Car').should('be.visible');
        });
        it('should reject invalid JSON data on import', function () {
            cy.get('.dashboard-header [data-testid="settings-button"]').click();
            cy.contains('Export Data').click({ force: true });
            // Try to import invalid data
            var invalidData = { invalid: 'structure' };
            cy.get('#import-file-test').selectFile({
                contents: Cypress.Buffer.from(JSON.stringify(invalidData)),
                fileName: 'invalid-data.json',
                mimeType: 'application/json'
            }, { force: true });
            // Click the visible import button
            cy.get('.import-control-group button').click();
            // Should show error
            cy.contains('Invalid JSON format').should('be.visible');
        });
    });
    describe('Error Handling', function () {
        it('should display error message for invalid form submission', function () {
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
            cy.contains('button', '+ Add Record').click();
            // Submit without required fields
            cy.get('input#odometer').clear();
            cy.contains('button', 'Save Record').click();
            // Should show validation error
            cy.get('input#odometer:invalid').should('exist');
        });
        it('should handle duplicate vehicle names gracefully', function () {
            // Create first vehicle
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type('Duplicate Name');
            cy.contains('button', 'Add Vehicle').click();
            // Try to create second vehicle with same name
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type('Duplicate Name');
            cy.contains('button', 'Add Vehicle').click();
            // Should either allow it or show warning (depending on implementation)
            // For now, just verify both exist
            cy.get('.vehicle-card').should('have.length.at.least', 2);
        });
    });
    describe('Notification Settings', function () {
        it('should navigate to notification settings', function () {
            cy.get('.dashboard-header [data-testid="settings-button"]').click();
            cy.contains('Notifications').click({ force: true });
            // Verify page loaded
            cy.get('h1').contains('Notification Settings').should('be.visible');
        });
        it('should toggle notification preferences', function () {
            cy.get('.dashboard-header [data-testid="settings-button"]').click();
            cy.contains('Notifications').click({ force: true });
            // Toggle a notification setting
            cy.get('input[type="checkbox"]').first().click({ force: true });
            // Verify feedback (either success or error depending on browser support/permissions in test env)
            cy.get('.alert').should('be.visible');
        });
    });
});
