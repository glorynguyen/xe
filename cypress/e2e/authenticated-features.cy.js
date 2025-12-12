// cypress/e2e/authenticated-features.cy.ts
// Comprehensive test suite for authenticated features using Firebase Emulator
describe('Authenticated Features with Firebase Emulator', function () {
    var testEmail = 'test@example.com';
    var testPassword = 'password123';
    var vehicleName = 'Test Workflow Car';
    before(function () {
        // Create test user once before all tests
        cy.createTestUser(testEmail, testPassword);
    });
    beforeEach(function () {
        // Sign in before each test
        cy.signInTestUser(testEmail, testPassword);
        // Set install prompt dismissed and visit app
        cy.window().then(function (win) {
            win.localStorage.setItem('installPromptDismissed', 'permanent');
        });
        cy.visit('/');
        // Handle landing page if it appears
        cy.get('body').then(function ($body) {
            if ($body.find('[data-testid="try-without-account-btn"]').length > 0) {
                cy.get('[data-testid="try-without-account-btn"]').click();
            }
        });
    });
    afterEach(function () {
        // Cleanup test data
        cy.window().then(function (win) {
            win.localStorage.removeItem('vehicles');
            win.localStorage.removeItem('maintenanceRecords');
        });
    });
    describe('Authentication Verification', function () {
        it('should authenticate with Firebase Emulator and verify in DB', function () {
            // Verify user is logged in via database
            cy.verifyAuthInDatabase();
            // Get user data and verify fields
            cy.window().then(function (win) {
                var keys = Object.keys(win.localStorage);
                var authKey = keys.find(function (k) { return k.startsWith('firebase:authUser'); });
                var authUser = JSON.parse(win.localStorage.getItem(authKey) || '{}');
                cy.getUserFromDatabase(authUser.uid).then(function (userData) {
                    expect(userData).to.not.be.null;
                    expect(userData.email).to.equal(testEmail);
                    expect(userData.uid).to.equal(authUser.uid);
                });
            });
        });
        it('should maintain session across page reloads', function () {
            // Verify logged in via DB
            cy.verifyAuthInDatabase();
            // Reload page
            cy.reload();
            // Should still be logged in (verified via DB)
            cy.verifyAuthInDatabase();
        });
    });
    describe.skip('Vehicle Management', function () {
        it('should create vehicle with authenticated user', function () {
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type('Emulator Test Car');
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', 'Emulator Test Car').should('be.visible');
        });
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
        it.skip('should edit vehicle information', function () {
            // Create vehicle
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type('Original Name');
            cy.get('input#model').type('Honda Civic');
            cy.get('input#year').type('2020');
            cy.contains('button', 'Add Vehicle').click();
            // Navigate to vehicle detail
            cy.contains('.vehicle-card', 'Original Name').click();
            // Navigate to edit vehicle page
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
        it.skip('should delete vehicle with confirmation', function () {
            // Create vehicle
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type('Vehicle To Delete');
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', 'Vehicle To Delete').click();
            // Add a record
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').clear().type('2024-01-01');
            cy.get('input#odometer').type('10000');
            cy.contains('button', 'Save Record').click();
            // Delete vehicle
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
    describe.skip('Maintenance Records', function () {
        beforeEach(function () {
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
        });
        it('should add maintenance record', function () {
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').clear().type('2024-01-15');
            cy.get('input#odometer').type('15000');
            cy.get('textarea#notes').type('Test note');
            cy.contains('button', 'Save Record').click();
            // Verify record is visible
            cy.contains('Jan 15, 2024').should('be.visible');
            cy.contains('15,000 km').should('be.visible');
            cy.contains('Test note').should('be.visible');
        });
        it('should persist maintenance history after reload', function () {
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
        it('should edit maintenance record', function () {
            // Create record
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
        it('should delete maintenance record with confirmation', function () {
            // Create record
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
        it('should show overdue status when maintenance is overdue', function () {
            // Add maintenance record from 200 days ago
            var pastDate = new Date();
            pastDate.setDate(pastDate.getDate() - 200);
            var formattedDate = pastDate.toISOString().split('T')[0];
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').clear().type(formattedDate);
            cy.get('input#odometer').type('10000');
            cy.contains('button', 'Save Record').click();
            // Go back to dashboard and check status
            cy.get('.back-btn').click();
            cy.contains('.vehicle-card', vehicleName).within(function () {
                cy.contains('Overdue').should('be.visible');
            });
        });
        it('should prevent odometer reading from decreasing', function () {
            // Create initial record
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
    });
    describe.skip('Custom Intervals and Settings', function () {
        beforeEach(function () {
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
        });
        it('should update vehicle intervals in settings', function () {
            // Add maintenance record first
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
        it('should calculate next maintenance based on custom intervals', function () {
            // Set custom intervals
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
    describe.skip('Custom Reminder Types', function () {
        beforeEach(function () {
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
        });
        it('should create new custom reminder type', function () {
            // Navigate to manage reminder types
            cy.get('.add-type-btn').click();
            // Create new type
            cy.get('[data-testid="add-reminder-type-btn"]').click();
            cy.get('input#name').type('Tire Rotation');
            cy.get('input#icon').clear().type('🔄');
            cy.get('input#intervalKm').type('10000');
            cy.get('input#intervalDays').type('180');
            cy.contains('button', 'Save Type').click();
            // Verify new type appears
            cy.contains('.type-card', 'Tire Rotation').should('be.visible');
            cy.contains('.type-card', 'Tire Rotation').should('contain', '10,000 km / 180 days');
        });
        it('should edit custom reminder type', function () {
            cy.get('.add-type-btn').click();
            // Create a custom type
            cy.get('[data-testid="add-reminder-type-btn"]').click();
            cy.get('input#name').type('Test Type');
            cy.get('input#intervalKm').type('5000');
            cy.contains('button', 'Save Type').click();
            // Edit the custom type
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
            cy.get('.add-type-btn').click();
            // Create a custom type
            cy.get('[data-testid="add-reminder-type-btn"]').click();
            cy.get('input#name').type('Type To Delete');
            cy.contains('button', 'Save Type').click();
            // Get initial count
            cy.get('.type-card').then(function ($cards) {
                var initialCount = $cards.length;
                // Delete the custom type
                cy.contains('.type-card', 'Type To Delete')
                    .find('[data-testid="delete-btn"]')
                    .click();
                // Confirm deletion
                cy.get('.modal-content').contains('button', 'Delete').click();
                // Verify type is removed
                cy.get('.type-card').should('have.length', initialCount - 1);
                cy.contains('.type-card', 'Type To Delete').should('not.exist');
            });
        });
        it('should use custom reminder type for maintenance records', function () {
            // Navigate to manage reminder types
            cy.get('.add-type-btn').click();
            // Create a custom reminder type
            cy.get('[data-testid="add-reminder-type-btn"]').click();
            cy.get('input#name').type('Custom Service');
            cy.get('input#icon').clear().type('⚙️');
            cy.get('input#intervalKm').type('15000');
            cy.contains('button', 'Save Type').click();
            // Go back to vehicle details
            cy.get('.back-btn').click();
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
    describe.skip('Data Export and Import', function () {
        it('should export data to JSON', function () {
            // Create some test data
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type('Export Test Car');
            cy.contains('button', 'Add Vehicle').click();
            // Navigate to data export
            cy.get('.dashboard-header [data-testid="settings-button"]').click();
            cy.contains('Export Data').click({ force: true });
            // Select JSON format
            cy.contains('JSON').click({ force: true });
            // Select all vehicles
            cy.contains('button', 'Select All').click({ force: true });
            cy.wait(1000);
            // Export data
            cy.get('.export-actions .btn-primary').should('be.visible');
            cy.get('.export-actions .btn-primary').click({ force: true });
            // Verify download initiated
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
            // Import data
            cy.get('#import-file-test').selectFile({
                contents: Cypress.Buffer.from(JSON.stringify(validData)),
                fileName: 'test-data.json',
                mimeType: 'application/json'
            }, { force: true });
            // Click import button
            cy.get('.import-control-group button').click();
            // Verify import success
            cy.contains('imported successfully').should('be.visible');
            cy.get('.back-btn').click();
            cy.contains('.vehicle-card', 'Imported Car').should('be.visible');
        });
    });
    describe.skip('Multiple Vehicles', function () {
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
            // Add different records to each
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
    describe.skip('Validation and Edge Cases', function () {
        beforeEach(function () {
            cy.contains('button', '+ Add Vehicle').click();
            cy.get('input#nickname').type(vehicleName);
            cy.contains('button', 'Add Vehicle').click();
            cy.contains('.vehicle-card', vehicleName).click();
        });
        it('should prevent adding maintenance record with future date', function () {
            cy.contains('button', '+ Add Record').click();
            cy.get('input#date').should('have.attr', 'max', new Date().toISOString().split('T')[0]);
        });
        it('should handle very long notes (character limit)', function () {
            cy.contains('button', '+ Add Record').click();
            cy.get('textarea#notes').should('have.attr', 'maxLength', '500');
        });
        it('should validate minimum odometer reading', function () {
            cy.contains('button', '+ Add Record').click();
            cy.get('input#odometer').should('have.attr', 'min', '0');
        });
        it('should validate required fields in forms', function () {
            cy.get('.back-btn').click();
            cy.contains('button', '+ Add Vehicle').click();
            cy.contains('button', 'Add Vehicle').click();
            cy.get('input#nickname:invalid').should('exist');
        });
    });
});
