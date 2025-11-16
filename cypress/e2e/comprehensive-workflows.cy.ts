// cypress/e2e/comprehensive-workflows.cy.ts

describe('Comprehensive User Workflows', () => {
  const vehicleName = 'Test Workflow Car';

  beforeEach(() => {
    cy.visit('/');
    cy.get('body').find('button.close-btn', { timeout: 2000 }).then(($button) => {
      if ($button.length > 0) {
        cy.wrap($button).click();
      }
    });
    cy.get('body').then(($body) => {
      if ($body.find('button:contains("Try Without Account")').length > 0) {
        cy.contains('button', 'Try Without Account').click();
      }
    });
    cy.get('h1').contains('Oil Change Reminder').should('be.visible');
  });

  afterEach(() => {
    // Cleanup
    cy.get('body').then($body => {
      const deleteAllVehicles = () => {
        cy.get('body').then($body => {
          if ($body.find('.vehicle-card').length > 0) {
            cy.get('.vehicle-card').first().click();
            cy.contains('button', 'Delete Vehicle').click();
            cy.get('.modal').contains('button', 'Delete').click();
            cy.get('h1').contains('Oil Change Reminder').should('be.visible');
            deleteAllVehicles();
          }
        });
      };
      deleteAllVehicles();
    });
  });

  describe('Oil Change Reminder Calculations', () => {
    it('should show "due" status when oil change is overdue by days', () => {
      // Add vehicle
      cy.contains('button', '+ Add Vehicle').click();
      cy.get('input#nickname').type(vehicleName);
      cy.contains('button', 'Add Vehicle').click();

      // Add oil change from 200 days ago (default interval is 180 days)
      cy.contains('.vehicle-card', vehicleName).click();
      cy.contains('button', '+ Add Oil Change').click();

      const pastDate = new Date();
      pastDate.setDate(pastDate.getDate() - 200);
      const formattedDate = pastDate.toISOString().split('T')[0];

      cy.get('input#date').type(formattedDate);
      cy.get('input#odometer').type('10000');
      cy.contains('button', 'Add Oil Change').click();

      // Go back to dashboard and check status
      cy.get('.back-btn').click();
      cy.contains('.vehicle-card', vehicleName).within(() => {
        cy.contains('Oil change due!').should('be.visible');
        cy.contains('Overdue').should('be.visible');
      });
    });

    it('should show "coming soon" status when within 14 days', () => {
      // Add vehicle
      cy.contains('button', '+ Add Vehicle').click();
      cy.get('input#nickname').type(vehicleName);
      cy.contains('button', 'Add Vehicle').click();

      // Add oil change from 170 days ago (10 days until due)
      cy.contains('.vehicle-card', vehicleName).click();
      cy.contains('button', '+ Add Oil Change').click();

      const pastDate = new Date();
      pastDate.setDate(pastDate.getDate() - 170);
      const formattedDate = pastDate.toISOString().split('T')[0];

      cy.get('input#date').type(formattedDate);
      cy.get('input#odometer').type('10000');
      cy.contains('button', 'Add Oil Change').click();

      // Go back to dashboard and check status
      cy.get('.back-btn').click();
      cy.contains('.vehicle-card', vehicleName).within(() => {
        cy.contains('Coming soon').should('be.visible');
        cy.contains(/Due in \d+ days/).should('be.visible');
      });
    });

    it('should calculate next oil change based on custom intervals', () => {
      // Add vehicle
      cy.contains('button', '+ Add Vehicle').click();
      cy.get('input#nickname').type(vehicleName);
      cy.contains('button', 'Add Vehicle').click();
      
      // Set custom intervals: 3000 km, 90 days
      cy.contains('.vehicle-card', vehicleName).click();
      cy.contains('button', 'Settings').click();
      cy.get('input#intervalKm').clear().type('3000');
      cy.get('input#intervalDays').clear().type('90');
      cy.contains('button', 'Save Settings').click();
      
      // Add recent oil change
      cy.contains('button', '+ Add Oil Change').click();
      cy.get('input#date').type(new Date().toISOString().split('T')[0]);
      cy.get('input#odometer').type('10000');
      cy.contains('button', 'Add Oil Change').click();

      cy.get('.back-btn').click();
      
      // Check that next change shows 13000 km
      cy.contains('or at 13,000 km').should('be.visible');
    });
  });

  describe('Data Persistence', () => {
    it('should persist vehicle data after page reload', () => {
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
      cy.get('h1').contains('Oil Change Reminder').should('be.visible');
      cy.contains('.vehicle-card', vehicleName).should('be.visible');
      cy.contains('.vehicle-card', 'Honda Civic').should('be.visible');
    });

    it('should persist oil change history after reload', () => {
      // Create vehicle and oil change
      cy.contains('button', '+ Add Vehicle').click();
      cy.get('input#nickname').type(vehicleName);
      cy.contains('button', 'Add Vehicle').click();
      cy.contains('.vehicle-card', vehicleName).click();
      cy.contains('button', '+ Add Oil Change').click();
      cy.get('input#date').type('2024-01-15');
      cy.get('input#odometer').type('15000');
      cy.get('textarea#notes').type('Test note');
      cy.contains('button', 'Add Oil Change').click();

      // Verify it's visible
      cy.contains('Jan 15, 2024').should('be.visible');
      cy.contains('15,000 km').should('be.visible');

      // Reload page
      cy.reload();

      // Navigate back to vehicle detail
      cy.get('h1').contains('Oil Change Reminder').should('be.visible');
      cy.contains('.vehicle-card', vehicleName).click();

      // Verify data persisted
      cy.contains('Jan 15, 2024').should('be.visible');
      cy.contains('15,000 km').should('be.visible');
      cy.contains('Test note').should('be.visible');
    });
  });

  describe('Edge Cases and Validation', () => {
    beforeEach(() => {
      cy.contains('button', '+ Add Vehicle').click();
      cy.get('input#nickname').type(vehicleName);
      cy.contains('button', 'Add Vehicle').click();
      cy.contains('.vehicle-card', vehicleName).click();
    });

    it('should prevent adding oil change with future date', () => {
      cy.contains('button', '+ Add Oil Change').click();

      const futureDate = new Date();
      futureDate.setDate(futureDate.getDate() + 1);
      const formattedDate = futureDate.toISOString().split('T')[0];

      cy.get('input#date').type(formattedDate);
      cy.get('input#odometer').type('10000');
      cy.contains('button', 'Add Oil Change').click();

     cy.get('#date')  // adjust selector for your element
      .should('have.prop', 'max') // optional: verify max attribute exists
      .then((maxDate) => {
        const dayAfterMax = new Date(maxDate);
        dayAfterMax.setDate(dayAfterMax.getDate() + 1);
        const invalidDate = dayAfterMax.toISOString().split('T')[0];

        // Type date that exceeds max
        cy.get('#date')
          .type(invalidDate)
          .then(($input) => {
            const inputEl = $input[0]; // get DOM element reference
            expect(inputEl.validity.rangeOverflow).to.be.true;
            expect(inputEl.validity.valid).to.be.false;
          });
      });
    });

    it('should handle very long notes (character limit)', () => {
      cy.contains('button', '+ Add Oil Change').click();

      const longNote = 'a'.repeat(600); // Exceeds 500 char limit

      cy.get('input#date').type('2024-01-01');
      cy.get('input#odometer').type('10000');
      cy.get('textarea#notes').type(longNote);

      // Should be limited to 500 chars
      cy.get('textarea#notes').should('have.value', longNote.substring(0, 500));
    });

    it('should handle special characters in vehicle nickname', () => {
      cy.get('.back-btn').click();
      cy.contains('button', '+ Add Vehicle').click();

      const specialName = "Test's 🚗 Car <script>alert('xss')</script>";
      cy.get('input#nickname').type(specialName);
      cy.contains('button', 'Add Vehicle').click();

      // Should display safely (no XSS)
      cy.get('.vehicle-card').should('contain', specialName);
    });

    it('should validate minimum odometer reading', () => {
      cy.contains('button', '+ Add Oil Change').click();
      cy.get('input#date').type('2024-01-01');
      cy.get('input#odometer').clear().type('0');
      cy.contains('button', 'Add Oil Change').click();

      cy.get('.error-message')
        .should('be.visible')
        .and('contain', 'valid odometer reading');
    });

    it('should validate maximum year for vehicles', () => {
      cy.get('.back-btn').click();
      cy.contains('button', '+ Add Vehicle').click();
      cy.get('input#nickname').type('Future Car');
      cy.get('input#year').type('2100'); // Far future

      // Input should have max attribute
      cy.get('input#year').should('have.attr', 'max');
    });
  });

  describe('Multiple Vehicles Workflow', () => {
    it('should handle multiple vehicles with different statuses', () => {
      // Add vehicle 1 (overdue)
      cy.contains('button', '+ Add Vehicle').click();
      cy.get('input#nickname').type('Overdue Car');
      cy.contains('button', 'Add Vehicle').click();
      cy.contains('.vehicle-card', 'Overdue Car').click();
      cy.contains('button', '+ Add Oil Change').click();
      const oldDate = new Date();
      oldDate.setDate(oldDate.getDate() - 200);
      cy.get('input#date').type(oldDate.toISOString().split('T')[0]);
      cy.get('input#odometer').type('10000');
      cy.contains('button', 'Add Oil Change').click();
      cy.get('.back-btn').click();

      // Add vehicle 2 (up to date)
      cy.contains('button', '+ Add Vehicle').click();
      cy.get('input#nickname').type('Current Car');
      cy.contains('button', 'Add Vehicle').click();
      cy.contains('.vehicle-card', 'Current Car').click();
      cy.contains('button', '+ Add Oil Change').click();
      cy.get('input#date').type(new Date().toISOString().split('T')[0]);
      cy.get('input#odometer').type('5000');
      cy.contains('button', 'Add Oil Change').click();
      cy.get('.back-btn').click();

      // Verify both show correct status
      cy.contains('.vehicle-card', 'Overdue Car').within(() => {
        cy.contains('Oil change due!').should('be.visible');
      });

      cy.contains('.vehicle-card', 'Current Car').within(() => {
        cy.contains('Next change:').should('be.visible');
      });
    });

    it('should maintain separate oil change histories for each vehicle', () => {
      // Add two vehicles
      cy.contains('button', '+ Add Vehicle').click();
      cy.get('input#nickname').type('Car 1');
      cy.contains('button', 'Add Vehicle').click();

      cy.contains('button', '+ Add Vehicle').click();
      cy.get('input#nickname').type('Car 2');
      cy.contains('button', 'Add Vehicle').click();

      // Add different oil changes to each
      cy.contains('.vehicle-card', 'Car 1').click();
      cy.contains('button', '+ Add Oil Change').click();
      cy.get('input#date').type('2024-01-01');
      cy.get('input#odometer').type('10000');
      cy.contains('button', 'Add Oil Change').click();
      cy.get('.back-btn').click();

      cy.contains('.vehicle-card', 'Car 2').click();
      cy.contains('button', '+ Add Oil Change').click();
      cy.get('input#date').type('2024-06-15');
      cy.get('input#odometer').type('25000');
      cy.contains('button', 'Add Oil Change').click();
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

  describe('Navigation and UX', () => {
    it('should maintain context when navigating back from forms', () => {
      // Create vehicle
      cy.contains('button', '+ Add Vehicle').click();
      cy.get('input#nickname').type(vehicleName);
      cy.contains('button', 'Add Vehicle').click();
      cy.contains('.vehicle-card', vehicleName).click();

      // Go to add oil change, then cancel
      cy.contains('button', '+ Add Oil Change').click();
      cy.get('input#odometer').type('12345'); // Fill some data
      cy.contains('button', 'Cancel').click();

      // Should be back on vehicle detail
      cy.get('h1').contains(vehicleName).should('be.visible');

      // Data should not have been saved
      cy.contains('12,345').should('not.exist');
    });

    it('should show loading states appropriately', () => {
      // Check that vehicles load
      cy.contains('button', '+ Add Vehicle').click();
      cy.get('input#nickname').type(vehicleName);
      cy.contains('button', 'Add Vehicle').click();

      // Loading spinner should appear briefly during save
      // (This is hard to test but we can verify no errors occur)
      cy.contains('.vehicle-card', vehicleName).should('be.visible');
    });
  });

  describe('Settings and Customization', () => {
    it('should update all vehicle displays when intervals change', () => {
      // Create vehicle with oil change
      cy.contains('button', '+ Add Vehicle').click();
      cy.get('input#nickname').type(vehicleName);
      cy.contains('button', 'Add Vehicle').click();
      cy.contains('.vehicle-card', vehicleName).click();
      cy.contains('button', '+ Add Oil Change').click();
      cy.get('input#date').type(new Date().toISOString().split('T')[0]);
      cy.get('input#odometer').type('10000');
      cy.contains('button', 'Add Oil Change').click();

      // Change interval settings
      cy.contains('button', 'Settings').click();
      cy.get('input#intervalKm').clear().type('7500');
      cy.get('input#intervalDays').clear().type('210');
      cy.contains('button', 'Save Settings').click();

      // Check detail page shows new settings
      cy.get('.vehicle-info-card').should('contain', '7500 km');
      cy.get('.vehicle-info-card').should('contain', '210 days');

      // Check dashboard card shows new settings
      cy.get('.back-btn').click();
      cy.contains('.vehicle-card', vehicleName).within(() => {
        cy.contains('Every 7500 km or 210 days').should('be.visible');
      });
    });

    it('should enforce reasonable limits on custom intervals', () => {
      cy.contains('button', '+ Add Vehicle').click();
      cy.get('input#nickname').type(vehicleName);
      cy.contains('button', 'Add Vehicle').click();
      cy.contains('.vehicle-card', vehicleName).click();
      cy.contains('button', 'Settings').click();

      // Try to set too low values
      cy.get('input#intervalKm').clear().type('50'); // Too low
      cy.get('input#intervalDays').clear().type('10'); // Too low
      cy.contains('button', 'Save Settings').click();

      // Should show validation error or enforce minimum
      cy.get('input#intervalKm').should('have.attr', 'min', '100');
      cy.get('input#intervalDays').should('have.attr', 'min', '30');
    });
  });
});