// cypress/e2e/oil-change-management.cy.ts

describe('Oil Change Management', () => {
  const vehicleNickname = 'Test Car for Oil Changes';

  // This block runs before each test in this suite.
  // It sets up a consistent state by ensuring a test vehicle exists.
  beforeEach(() => {
    cy.visit('/');

    // Close the "Install" PWA prompt if it appears.
    cy.get('body').find('button.close-btn', { timeout: 2000 }).then(($button) => {
      if ($button.length > 0) {
        cy.log('Install prompt found. Closing it.');
        cy.wrap($button).click();
      }
    });

    // Navigate from the landing page to the dashboard if necessary.
    cy.get('body').then(($body) => {
      if ($body.find('button:contains("Try Without Account")').length > 0) {
        cy.log('On landing page. Clicking to enter app.');
        cy.contains('button', 'Try Without Account').click();
      }
    });

    // Ensure we are on the dashboard.
    cy.get('h1').contains('Oil Change Reminder').should('be.visible');

    // Create a vehicle to be used for the oil change tests.
    // This makes each test self-contained and not reliant on previous state.
    cy.contains('button', '+ Add Vehicle').click();
    cy.get('input#nickname').type(vehicleNickname);
    cy.get('input#model').type('Toyota Corolla');
    cy.contains('button', 'Add Vehicle').click();

    // Verify the vehicle was created before proceeding.
    cy.contains('h3', vehicleNickname).should('be.visible');
  });

  // This block runs once after all tests in this suite are complete.
  // It cleans up any vehicles created during the tests.
  after(() => {
    cy.log('--- Cleaning up all test vehicles ---');

    // Ensure we are on the dashboard before starting cleanup.
    cy.visit('/');
    cy.get('body').then(($body) => {
      if ($body.find('button:contains("Try Without Account")').length > 0) {
        cy.contains('button', 'Try Without Account').click();
      }
    });
    cy.get('h1').contains('Oil Change Reminder').should('be.visible');

    // Recursive function to delete all vehicles with the specific test nickname.
    const deleteTestVehicles = () => {
      cy.get('body').then($body => {
        // Check if any vehicle card with the test nickname exists.
        if ($body.find(`.vehicle-card:contains("${vehicleNickname}")`).length > 0) {
          cy.log(`Found a vehicle named "${vehicleNickname}" to delete.`);
          
          // Click the first matching vehicle to go to its detail page.
          cy.contains('.vehicle-card', vehicleNickname).first().click();
          
          // Delete the vehicle via the confirmation modal.
          cy.contains('button', 'Delete Vehicle').click();
          cy.get('.modal').contains('button', 'Delete').click();

          // Wait to be returned to the dashboard.
          cy.get('h1').contains('Oil Change Reminder').should('be.visible');

          // Call the function again to check for more vehicles to delete.
          deleteTestVehicles();
        } else {
          cy.log('Cleanup complete. No more test vehicles found.');
        }
      });
    };

    // Start the cleanup process.
    deleteTestVehicles();
  });


  it('should allow a user to add a new oil change', () => {
    // Navigate to the vehicle's detail page.
    cy.contains('.vehicle-card', vehicleNickname).click();

    // Navigate to the "Add Oil Change" page.
    cy.contains('button', '+ Add Oil Change').click();
    cy.get('h1').contains('Add Oil Change').should('be.visible');

    // Define the oil change details.
    const oilChangeDate = '2024-05-10';
    const odometerReading = '15000';
    const notes = 'Used synthetic oil and a new filter.';

    // Fill out the form.
    cy.get('input#date').type(oilChangeDate);
    cy.get('input#odometer').type(odometerReading);
    cy.get('textarea#notes').type(notes);

    // Submit the form.
    cy.contains('button', 'Add Oil Change').click();

    // Verify redirection to the vehicle detail page.
    cy.get('h1').contains(vehicleNickname).should('be.visible');

    // Verify the new oil change record is displayed correctly.
    cy.get('.oil-changes-list').should('be.visible');
    cy.contains('.oil-change-item', 'May 10, 2024').within(() => {
      cy.contains('15,000 km').should('be.visible');
      cy.contains(notes).should('be.visible');
    });
  });

  context('Oil Change Form Validation', () => {
    beforeEach(() => {
      // Navigate to the add oil change form for each validation test
      cy.contains('.vehicle-card', vehicleNickname).click();
      cy.contains('button', '+ Add Oil Change').click();
    });

    it('should show a custom error for an invalid odometer reading (custom JS validation)', () => {
      cy.get('input#date').type('2024-01-01');
      cy.get('input#odometer').type('0'); // Our logic considers 0 invalid
      cy.contains('button', 'Add Oil Change').click();

      cy.get('.error-message').should('be.visible').and('contain', 'Please enter a valid odometer reading');
      cy.get('h1').contains('Add Oil Change').should('be.visible');
    });
  });

  it('should allow a user to edit an oil change record', () => {
    // --- SETUP: Add an initial oil change to edit ---
    cy.contains('.vehicle-card', vehicleNickname).click();
    cy.contains('button', '+ Add Oil Change').click();
    cy.get('input#date').type('2024-01-01');
    cy.get('input#odometer').type('10000');
    cy.get('textarea#notes').type('Original note');
    cy.contains('button', 'Add Oil Change').click();
    cy.contains('.oil-change-item', '10,000 km').should('be.visible');

    // --- TEST: Navigate and Edit ---
    // Find the record and click the edit button.
    cy.contains('.oil-change-item', '10,000 km').find('.btn-edit').click();

    // Verify we are on the edit page and the form is pre-filled.
    cy.get('h1').contains('Edit Oil Change').should('be.visible');
    cy.get('input#date').should('have.value', '2024-01-01');
    cy.get('input#odometer').should('have.value', '10000');
    cy.get('textarea#notes').should('have.value', 'Original note');

    // Define updated details.
    const updatedDate = '2024-02-15';
    const updatedOdometer = '12345';
    const updatedNotes = 'Updated with premium filter.';

    // Fill the form with new details.
    cy.get('input#date').clear().type(updatedDate);
    cy.get('input#odometer').clear().type(updatedOdometer);
    cy.get('textarea#notes').clear().type(updatedNotes);

    // Save the changes.
    cy.contains('button', 'Save Changes').click();

    // --- VERIFICATION ---
    // Check that the record is updated on the detail page.
    cy.get('h1').contains(vehicleNickname).should('be.visible');
    cy.contains('.oil-change-item', '10,000 km').should('not.exist'); // Old record is gone.

    cy.contains('.oil-change-item', 'Feb 15, 2024').within(() => {
      cy.contains('12,345 km').should('be.visible');
      cy.contains(updatedNotes).should('be.visible');
    });
  });

  it('should allow a user to delete an oil change record', () => {
    // --- SETUP: Add a record to be deleted ---
    cy.contains('.vehicle-card', vehicleNickname).click();
    cy.contains('button', '+ Add Oil Change').click();
    cy.get('input#date').type('2023-12-25');
    cy.get('input#odometer').type('20000');
    cy.contains('button', 'Add Oil Change').click();
    cy.contains('.oil-change-item', '20,000 km').should('be.visible');
    
    // --- TEST: Navigate and Delete ---
    // Find the record and click its delete button.
    cy.contains('.oil-change-item', '20,000 km').find('.btn-delete').click();

    // Verify the confirmation modal appears.
    cy.get('.modal-overlay').should('be.visible');
    cy.contains('h3', 'Delete Oil Change Record?').should('be.visible');

    // Confirm the deletion within the modal.
    cy.get('.modal').contains('button', 'Delete').click();

    // --- VERIFICATION ---
    // Verify the modal is gone and the record is removed from the list.
    cy.get('.modal-overlay').should('not.exist');
    cy.contains('.oil-change-item', '20,000 km').should('not.exist');

    // Verify the empty state message is shown.
    cy.get('.empty-state').should('contain', 'No oil change records yet');
  });

  it('should allow a user to update oil change interval settings', () => {
    // --- SETUP & NAVIGATION ---
    // Navigate to the vehicle detail page.
    cy.contains('.vehicle-card', vehicleNickname).click();
    cy.get('h1').contains(vehicleNickname).should('be.visible');
    
    // Navigate to the settings page.
    cy.contains('button', 'Settings').click();
    cy.get('h1').contains('Oil Change Settings').should('be.visible');

    // Verify default settings are pre-filled.
    cy.get('input#intervalKm').should('have.value', '5000');
    cy.get('input#intervalDays').should('have.value', '180');

    // --- UPDATE SETTINGS ---
    // Define new interval values.
    const newKmInterval = '7500';
    const newDaysInterval = '210';

    // Clear and type the new values into the form.
    cy.get('input#intervalKm').clear().type(newKmInterval);
    cy.get('input#intervalDays').clear().type(newDaysInterval);

    // Save the new settings.
    cy.contains('button', 'Save Settings').click();

    // --- VERIFICATION ---
    // Verify we are back on the detail page.
    cy.get('h1').contains(vehicleNickname).should('be.visible');
    
    // Verify the new settings are displayed on the detail page.
    cy.get('.vehicle-info-card').should('contain', `${newKmInterval} km or ${newDaysInterval} days`);

    // Navigate back to the dashboard to check the card.
    cy.get('.back-btn').click();
    cy.get('h1').contains('Oil Change Reminder').should('be.visible');

    // Verify the vehicle card on the dashboard shows the updated interval.
    cy.contains('.vehicle-card', vehicleNickname).within(() => {
        cy.get('.interval-info').should('contain', `Every ${newKmInterval} km or ${newDaysInterval} days`);
    });
  });
});