// cypress/support/commands.ts
// Add this to the bottom of the file
Cypress.Commands.add('ensureOnDashboard', function () {
    cy.visit('/');
    cy.get('body').then(function ($body) {
        if ($body.find('button.close-btn').length > 0) {
            cy.log('Install prompt found. Closing it.');
            cy.get('button.close-btn').click();
        }
        if ($body.find('button:contains("Try Without Account")').length > 0) {
            cy.log('On landing page. Clicking to enter app.');
            cy.contains('button', 'Try Without Account').click();
        }
    });
    cy.get('h1').contains('Oil Change Reminder').should('be.visible');
});
