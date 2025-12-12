describe('Feature Screenshots', function () {
    var vehicleName = 'Screenshot Demo Car';
    beforeEach(function () {
        // Clear DB to start fresh
        cy.clearIndexedDB('OilReminderDB');
        // Dismiss install prompt
        cy.visit('/', {
            onBeforeLoad: function (win) {
                win.localStorage.setItem('installPromptDismissed', 'permanent');
            }
        });
    });
    it('should capture screenshots of all main features', function () {
        cy.viewport(1280, 800);
        // Wait for loading to finish
        cy.get('.loading-container', { timeout: 10000 }).should('not.exist');
        // Wait for dashboard to load
        cy.get('.dashboard-content', { timeout: 20000 }).should('be.visible');
        // 1. Dashboard (Adaptive)
        cy.get('body').then(function ($body) {
            if ($body.find('.empty-state').length > 0) {
                cy.screenshot('01-dashboard-empty');
                cy.contains('button', 'Add Vehicle').click();
            }
            else {
                cy.screenshot('01-dashboard-populated-initial');
                // Try to click add button, or just visit the URL
                if ($body.find('.dashboard-actions button').length > 0) {
                    cy.get('.dashboard-actions button').contains('Add Vehicle').click();
                }
                else {
                    cy.log('Add button not found, navigating directly');
                    cy.visit('/add-vehicle');
                }
            }
        });
        // 2. Add Vehicle Form
        cy.get('h1').contains('Add New Vehicle').should('be.visible');
        cy.screenshot('02-add-vehicle-form');
        // Fill form
        cy.get('input#nickname').type(vehicleName);
        cy.get('input#model').type('Tesla Model 3');
        cy.get('input#year').type('2024');
        cy.get('input#oil-change-km').clear().type('10000');
        cy.contains('button', 'Add Vehicle').click();
        // 3. Dashboard with Vehicle
        cy.contains('.vehicle-card', vehicleName).should('be.visible');
        cy.screenshot('03-dashboard-with-vehicle');
        // 4. Vehicle Details (Empty)
        cy.contains('.vehicle-card', vehicleName).click();
        cy.contains('h1', vehicleName).should('be.visible');
        cy.screenshot('04-vehicle-details-empty');
        // 5. Add Record Form
        cy.contains('button', '+ Add Record').click();
        cy.get('h1').contains('Add Maintenance Record').should('be.visible');
        cy.screenshot('05-add-record-form');
        // Fill record
        cy.get('input#date').clear().type('2024-01-15');
        cy.get('input#odometer').type('5000');
        cy.get('textarea#notes').type('First service checkup');
        cy.contains('button', 'Save Record').click();
        // 6. Vehicle Details (With Records)
        cy.contains('.record-card', '5,000 km').should('be.visible');
        cy.screenshot('06-vehicle-details-with-records');
        // 7. Settings / Edit Vehicle
        cy.get('.settings-btn').click();
        cy.get('h1').contains('Vehicle Settings').should('be.visible');
        cy.screenshot('07-vehicle-settings');
        cy.get('.back-btn').click();
        // 8. Reminder Types
        cy.get('.back-btn').click(); // Back to dashboard
        cy.get('[data-testid="settings-button"]').click(); // Main settings/menu
        cy.contains('Manage Reminder Types').click();
        cy.get('h1').contains('Reminder Types').should('be.visible');
        cy.screenshot('08-reminder-types');
        // 9. Add Reminder Type
        cy.get('.add-type-btn').click();
        cy.get('h2').contains('Add Reminder Type').should('be.visible');
        cy.screenshot('09-add-reminder-type-modal');
        cy.get('.close-btn').click();
        // 10. Data Export
        cy.get('.back-btn').click(); // Back to dashboard
        cy.get('[data-testid="settings-button"]').click();
        cy.contains('Export Data').click();
        cy.get('h1').contains('Export Data').should('be.visible');
        cy.screenshot('10-data-export');
    });
});
