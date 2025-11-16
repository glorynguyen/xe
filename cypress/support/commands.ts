// cypress/support/commands.ts

// Add this to the bottom of the file
Cypress.Commands.add('ensureOnDashboard', () => {
  cy.visit('/');

  cy.get('body').then(($body) => {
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

// You'll also need to add the command to Cypress's type definitions.
// At the top of the file, or in a separate `index.d.ts` file in the support folder:
declare global {
  namespace Cypress {
    interface Chainable {
      ensureOnDashboard(): Chainable<void>;
    }
  }
}