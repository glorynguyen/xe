describe('Vehicle Management', () => {
  // This block runs before each test in this file.
  // It ensures the app is in a consistent state (on the dashboard).
  beforeEach(() => {
    cy.visit('/');
    // Close the "Install" PWA prompt if it appears.
    // This uses a short timeout to avoid failing if the prompt doesn't show up.
    cy.get('body').find('button.close-btn', { timeout: 2000 }).then(($button) => {
      if ($button.length > 0) {
        cy.log('Install prompt found. Closing it.');
        cy.wrap($button).click();
      } else {
        cy.log('Install prompt did not appear. Continuing.');
      }
    });

    // If on the landing page, click the button to enter the app.
    cy.get('body').then(($body) => {
      if ($body.find('button:contains("Try Without Account")').length > 0) {
        cy.log('On landing page. Clicking to enter app.');
        cy.contains('button', 'Try Without Account').click();
      }
    });

    // Final check to ensure we are on the dashboard before proceeding.
    cy.get('h1').contains('Oil Change Reminder').should('be.visible');
  });

  // This block runs after each test to clean up any created vehicles.
  afterEach(() => {
    cy.log('--- Cleaning up created vehicles ---');

    // A recursive function to delete all vehicles from the UI.
    const deleteAllVehicles = () => {
      // Check the body for any vehicle cards without failing the test if none exist.
      cy.get('body').then($body => {
        if ($body.find('.vehicle-card').length > 0) {
          cy.log('Found a vehicle to delete.');

          // Click the first vehicle card to go to its detail page.
          cy.get('.vehicle-card').first().click();

          // Click the delete button and confirm in the modal.
          cy.contains('button', 'Delete Vehicle').click();
          cy.get('.modal').contains('button', 'Delete').click();

          // Wait to be returned to the dashboard.
          cy.get('h1').contains('Oil Change Reminder').should('be.visible');

          // Recursively call the function again to check for more vehicles.
          deleteAllVehicles();
        } else {
          // If no vehicles are found, the cleanup is complete.
          cy.log('Cleanup complete. No more vehicles found.');
        }
      });
    };

    // Start the cleanup process.
    deleteAllVehicles();
  });
  // Test case for adding a vehicle.
  it('should allow a user to add a new vehicle', () => {
    // Navigate to the "Add Vehicle" page.
    cy.contains('button', '+ Add Vehicle').click();
    cy.get('h1').contains('Add Vehicle').should('be.visible');
    // Define vehicle details.
    const vehicleNickname = 'My Test Motorcycle';
    const vehicleModel = 'Honda Wave 110i';
    const vehicleYear = '2023';

    // Fill out the form.
    cy.get('input#nickname').should('be.visible').type(vehicleNickname);
    cy.get('input#model').type(vehicleModel);
    cy.get('input#year').type(vehicleYear);

    // Submit the form.
    cy.contains('button', 'Add Vehicle').click();

    // Verify redirection to the dashboard and the presence of the new vehicle.
    cy.get('h1').contains('Oil Change Reminder');

    // Check that the card exists with the correct nickname.
    cy.get('.vehicle-card')
      .contains('h3', vehicleNickname)
      .should('be.visible');

    // Scope assertions within the new vehicle's card for accuracy.
    cy.get('.vehicle-card')
      .contains(vehicleNickname)
      .parents('.vehicle-card')
      .within(() => {
        cy.contains('.vehicle-model', vehicleModel).should('be.visible');
        cy.contains('.vehicle-year', vehicleYear).should('be.visible');
      });
  });
  // Test case for editing a vehicle.
  it('should allow a user to edit an existing vehicle', () => {
    // --- SETUP: Add a vehicle to edit ---
    cy.contains('button', '+ Add Vehicle').click();
    cy.get('input#nickname').type('Original Car');
    cy.get('input#model').type('Toyota Camry');
    cy.get('input#year').type('2020');
    cy.contains('button', 'Add Vehicle').click();
    cy.contains('h3', 'Original Car').should('be.visible');
    // --- TEST: Navigate and Edit ---
    // Go to the vehicle's detail page.
    cy.contains('.vehicle-card', 'Original Car').click();
    cy.get('h1').contains('Original Car').should('be.visible');

    // Click the edit button.
    cy.contains('button', 'Edit Info').click();
    cy.get('h1').contains('Edit Vehicle').should('be.visible');

    // Define updated details.
    const updatedNickname = 'Updated Sedan';
    const updatedModel = 'Honda Accord';
    const updatedYear = '2022';

    // Fill the form with new details.
    cy.get('input#nickname').clear().type(updatedNickname);
    cy.get('input#model').clear().type(updatedModel);
    cy.get('input#year').clear().type(updatedYear);

    // Save the changes.
    cy.contains('button', 'Save Changes').click();

    // --- VERIFICATION ---
    // Check that we are back on the detail page with updated info.
    cy.get('h1').contains(updatedNickname).should('be.visible');
    cy.contains(updatedModel).should('be.visible');
    cy.contains(updatedYear).should('be.visible');

    // Go back to the dashboard.
    cy.get('.back-btn').click();
    cy.get('h1').contains('Oil Change Reminder').should('be.visible');

    // Verify the card on the dashboard is updated.
    cy.get('.vehicle-card').contains(updatedNickname).parents('.vehicle-card').within(() => {
      cy.contains('.vehicle-model', updatedModel).should('be.visible');
      cy.contains('.vehicle-year', updatedYear).should('be.visible');
    });

    // Verify the old information is gone.
    cy.contains('h3', 'Original Car').should('not.exist');
  });
  // Test case for deleting a vehicle.
  it('should allow a user to delete a vehicle', () => {
    // --- SETUP: Add a vehicle to delete ---
    cy.contains('button', '+ Add Vehicle').click();
    cy.get('input#nickname').type('Deletable Car');
    cy.contains('button', 'Add Vehicle').click();
    cy.contains('h3', 'Deletable Car').should('be.visible');
    // --- TEST: Navigate and Delete ---
    // Go to the vehicle's detail page.
    cy.contains('.vehicle-card', 'Deletable Car').click();
    cy.get('h1').contains('Deletable Car').should('be.visible');

    // Click the delete button to open the confirmation modal.
    cy.contains('button', 'Delete Vehicle').click();

    // The modal should be visible.
    cy.get('.modal-overlay').should('be.visible');
    cy.contains('h3', 'Delete Vehicle?').should('be.visible');

    // Confirm the deletion within the modal.
    cy.get('.modal').within(() => {
      cy.contains('button', 'Delete').click();
    });

    // --- VERIFICATION ---
    // Verify redirection to the dashboard.
    cy.get('h1').contains('Oil Change Reminder').should('be.visible');

    // Verify the vehicle has been removed from the dashboard.
    cy.contains('h3', 'Deletable Car').should('not.exist');
  });
});