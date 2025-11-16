describe('Landing Page', () => {
  it('should load the page and display the main heading', () => {
    // 1. Visit the development server URL
    // Make sure your Vite dev server is running!
    cy.visit('http://localhost:5173');

    // 2. Find the H1 element and assert it contains the correct text
    cy.get('h1').contains('Never Forget an Oil Change Again');

    // 3. Find the "Try Without Account" button and check if it's visible
    cy.contains('button', 'Try Without Account').should('be.visible');
  });
});