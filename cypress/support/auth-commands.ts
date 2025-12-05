// cypress/support/auth-commands.ts
// Custom commands for authentication testing

import { User } from '../../src/types';

/**
 * Mock login với user data giả lập
 * Phù hợp cho testing các tính năng không cần Firebase thật
 */
Cypress.Commands.add('loginWithMockUser', (mockUser?: Partial<User>) => {
    const defaultUser: User = {
        uid: 'test-user-123',
        email: 'test@example.com',
        displayName: 'Test User',
        photoURL: 'https://via.placeholder.com/150',
        fcmToken: null,
        ...mockUser
    };

    cy.window().then((win) => {
        // Set mock user data vào localStorage
        win.localStorage.setItem('mockAuthUser', JSON.stringify(defaultUser));

        // Mock Firebase auth state
        const mockAuth = {
            currentUser: defaultUser,
            onAuthStateChanged: (callback: any) => {
                setTimeout(() => callback(defaultUser), 0);
                return () => { };
            }
        };

        // Store mock auth
        (win as any).__mockAuth = mockAuth;
    });
});

/**
 * Tạo test user trong Firebase Emulator
 * Yêu cầu Firebase Emulator đang chạy
 */
Cypress.Commands.add('createTestUser', (email: string, password: string) => {
    return cy.request({
        method: 'POST',
        url: 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key',
        body: {
            email,
            password,
            returnSecureToken: true
        },
        failOnStatusCode: false
    }).then((response) => {
        if (response.status === 200) {
            cy.log(`Created test user: ${email}`);
            return cy.wrap(response.body);
        } else {
            cy.log(`User ${email} might already exist`);
            return cy.wrap(null);
        }
    });
});

/**
 * Sign in với test user trong Firebase Emulator
 */
Cypress.Commands.add('signInTestUser', (email: string, password: string) => {
    return cy.session([email, password], () => {
        cy.request({
            method: 'POST',
            url: 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key',
            body: {
                email,
                password,
                returnSecureToken: true
            }
        }).then((response) => {
            const { idToken, refreshToken, localId } = response.body;

            // Store user data in Firestore Emulator
            cy.request({
                method: 'PATCH',
                url: `http://127.0.0.1:8081/v1/projects/demo-test-project/databases/(default)/documents/users/${localId}`,
                body: {
                    fields: {
                        uid: { stringValue: localId },
                        email: { stringValue: email },
                        displayName: { stringValue: email.split('@')[0] },
                        photoURL: { nullValue: null },
                        fcmToken: { nullValue: null },
                        createdAt: { timestampValue: new Date().toISOString() },
                        lastLoginAt: { timestampValue: new Date().toISOString() }
                    }
                }
            });

            cy.window().then((win) => {
                // Set Firebase auth token
                const authUser = {
                    uid: localId,
                    email,
                    emailVerified: false,
                    isAnonymous: false,
                    providerData: [{
                        providerId: 'password',
                        uid: email,
                        displayName: null,
                        email,
                        phoneNumber: null,
                        photoURL: null
                    }],
                    stsTokenManager: {
                        refreshToken,
                        accessToken: idToken,
                        expirationTime: Date.now() + 3600000
                    },
                    createdAt: Date.now().toString(),
                    lastLoginAt: Date.now().toString(),
                    apiKey: 'fake-api-key',
                    appName: '[DEFAULT]'
                };

                // Store in localStorage with Firebase's key format
                const projectId = 'demo-test-project';
                const key = `firebase:authUser:fake-api-key:[DEFAULT]`;
                win.localStorage.setItem(key, JSON.stringify(authUser));
            });
        });
    }, {
        validate() {
            // Validate session via database instead of localStorage
            cy.verifyAuthInDatabase();
        }
    });
});

/**
 * Logout user
 */
Cypress.Commands.add('logoutUser', () => {
    cy.window().then((win) => {
        // Clear all Firebase auth data
        const keys = Object.keys(win.localStorage);
        keys.forEach(key => {
            if (key.startsWith('firebase:')) {
                win.localStorage.removeItem(key);
            }
        });

        // Clear mock auth
        delete (win as any).__mockAuth;
        win.localStorage.removeItem('mockAuthUser');
    });
});

/**
 * Bypass authentication - click "Try Without Account"
 */
Cypress.Commands.add('bypassAuth', () => {
    cy.visit('/');
    cy.get('body').then(($body) => {
        if ($body.find('[data-testid="try-without-account-btn"]').length > 0) {
            cy.get('[data-testid="try-without-account-btn"]').click();
        }
    });
});

/**
 * Verify authentication by checking Firestore database
 */
Cypress.Commands.add('verifyAuthInDatabase', () => {
    cy.window().then((win) => {
        const keys = Object.keys(win.localStorage);
        const authKey = keys.find(k => k.startsWith('firebase:authUser'));

        if (!authKey) {
            throw new Error('No auth user found in localStorage');
        }

        const authUser = JSON.parse(win.localStorage.getItem(authKey) || '{}');
        const userId = authUser.uid;

        // Verify user exists in Firestore
        cy.request({
            method: 'GET',
            url: `http://127.0.0.1:8081/v1/projects/demo-test-project/databases/(default)/documents/users/${userId}`,
            failOnStatusCode: false
        }).then((response) => {
            expect(response.status).to.eq(200);
            expect(response.body.fields.uid.stringValue).to.eq(userId);
            expect(response.body.fields.email.stringValue).to.exist;
        });
    });
});

/**
 * Get user data from Firestore database
 */
Cypress.Commands.add('getUserFromDatabase', (userId: string) => {
    return cy.request({
        method: 'GET',
        url: `http://127.0.0.1:8081/v1/projects/demo-test-project/databases/(default)/documents/users/${userId}`,
        failOnStatusCode: false
    }).then((response) => {
        if (response.status === 200) {
            // Convert Firestore format to plain object
            const fields = response.body.fields;
            return {
                uid: fields.uid?.stringValue,
                email: fields.email?.stringValue,
                displayName: fields.displayName?.stringValue,
                photoURL: fields.photoURL?.stringValue || null,
                fcmToken: fields.fcmToken?.stringValue || null,
                createdAt: fields.createdAt?.timestampValue,
                lastLoginAt: fields.lastLoginAt?.timestampValue
            };
        }
        return null;
    });
});

/**
 * Clear all Firestore data (for cleanup)
 */
Cypress.Commands.add('clearFirestoreData', () => {
    return cy.request({
        method: 'DELETE',
        url: 'http://127.0.0.1:8081/emulator/v1/projects/demo-test-project/databases/(default)/documents',
        failOnStatusCode: false
    });
});

// TypeScript declarations
declare global {
    namespace Cypress {
        interface Chainable {
            /**
             * Login với mock user data (không cần Firebase)
             * @param mockUser - Partial user data để override defaults
             * @example cy.loginWithMockUser({ displayName: 'John Doe' })
             */
            loginWithMockUser(mockUser?: Partial<User>): Chainable<void>;

            /**
             * Tạo test user trong Firebase Emulator
             * @param email - Email của test user
             * @param password - Password của test user
             * @example cy.createTestUser('test@example.com', 'password123')
             */
            createTestUser(email: string, password: string): Chainable<any>;

            /**
             * Sign in với test user trong Firebase Emulator
             * @param email - Email của test user
             * @param password - Password của test user
             * @example cy.signInTestUser('test@example.com', 'password123')
             */
            signInTestUser(email: string, password: string): Chainable<void>;

            /**
             * Logout user hiện tại
             * @example cy.logoutUser()
             */
            logoutUser(): Chainable<void>;

            /**
             * Bypass authentication bằng cách click "Try Without Account"
             * @example cy.bypassAuth()
             */
            bypassAuth(): Chainable<void>;
            /**
             * Verify authentication by checking Firestore database
             * @example cy.verifyAuthInDatabase()
             */
            verifyAuthInDatabase(): Chainable<void>;

            /**
             * Get user data from Firestore database
             * @param userId - User ID to fetch
             * @example cy.getUserFromDatabase('user-123')
             */
            getUserFromDatabase(userId: string): Chainable<any>;

            /**
             * Clear all Firestore data (for cleanup)
             * @example cy.clearFirestoreData()
             */
            clearFirestoreData(): Chainable<any>;
        }
    }
}

export { };
