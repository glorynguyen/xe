"use strict";
// cypress/support/auth-commands.ts
// Custom commands for authentication testing
var __assign = (this && this.__assign) || function () {
    __assign = Object.assign || function(t) {
        for (var s, i = 1, n = arguments.length; i < n; i++) {
            s = arguments[i];
            for (var p in s) if (Object.prototype.hasOwnProperty.call(s, p))
                t[p] = s[p];
        }
        return t;
    };
    return __assign.apply(this, arguments);
};
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * Mock login với user data giả lập
 * Phù hợp cho testing các tính năng không cần Firebase thật
 */
Cypress.Commands.add('loginWithMockUser', function (mockUser) {
    var defaultUser = __assign({ uid: 'test-user-123', email: 'test@example.com', displayName: 'Test User', photoURL: 'https://via.placeholder.com/150', fcmToken: null }, mockUser);
    cy.window().then(function (win) {
        // Set mock user data vào localStorage
        win.localStorage.setItem('mockAuthUser', JSON.stringify(defaultUser));
        // Mock Firebase auth state
        var mockAuth = {
            currentUser: defaultUser,
            onAuthStateChanged: function (callback) {
                setTimeout(function () { return callback(defaultUser); }, 0);
                return function () { };
            }
        };
        // Store mock auth
        win.__mockAuth = mockAuth;
    });
});
/**
 * Tạo test user trong Firebase Emulator
 * Yêu cầu Firebase Emulator đang chạy
 */
Cypress.Commands.add('createTestUser', function (email, password) {
    return cy.request({
        method: 'POST',
        url: 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key',
        body: {
            email: email,
            password: password,
            returnSecureToken: true
        },
        failOnStatusCode: false
    }).then(function (response) {
        if (response.status === 200) {
            cy.log("Created test user: ".concat(email));
            return cy.wrap(response.body);
        }
        else {
            cy.log("User ".concat(email, " might already exist"));
            return cy.wrap(null);
        }
    });
});
/**
 * Sign in với test user trong Firebase Emulator
 */
Cypress.Commands.add('signInTestUser', function (email, password) {
    return cy.session([email, password], function () {
        cy.request({
            method: 'POST',
            url: 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key',
            body: {
                email: email,
                password: password,
                returnSecureToken: true
            }
        }).then(function (response) {
            var _a = response.body, idToken = _a.idToken, refreshToken = _a.refreshToken, localId = _a.localId;
            // Store user data in Firestore Emulator
            cy.request({
                method: 'PATCH',
                url: "http://127.0.0.1:8081/v1/projects/demo-test-project/databases/(default)/documents/users/".concat(localId),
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
            cy.window().then(function (win) {
                // Set Firebase auth token
                var authUser = {
                    uid: localId,
                    email: email,
                    emailVerified: false,
                    isAnonymous: false,
                    providerData: [{
                            providerId: 'password',
                            uid: email,
                            displayName: null,
                            email: email,
                            phoneNumber: null,
                            photoURL: null
                        }],
                    stsTokenManager: {
                        refreshToken: refreshToken,
                        accessToken: idToken,
                        expirationTime: Date.now() + 3600000
                    },
                    createdAt: Date.now().toString(),
                    lastLoginAt: Date.now().toString(),
                    apiKey: 'fake-api-key',
                    appName: '[DEFAULT]'
                };
                // Store in localStorage with Firebase's key format
                var projectId = 'demo-test-project';
                var key = "firebase:authUser:fake-api-key:[DEFAULT]";
                win.localStorage.setItem(key, JSON.stringify(authUser));
            });
        });
    }, {
        validate: function () {
            // Validate session via database instead of localStorage
            cy.verifyAuthInDatabase();
        }
    });
});
/**
 * Logout user
 */
Cypress.Commands.add('logoutUser', function () {
    cy.window().then(function (win) {
        // Clear all Firebase auth data
        var keys = Object.keys(win.localStorage);
        keys.forEach(function (key) {
            if (key.startsWith('firebase:')) {
                win.localStorage.removeItem(key);
            }
        });
        // Clear mock auth
        delete win.__mockAuth;
        win.localStorage.removeItem('mockAuthUser');
    });
});
/**
 * Bypass authentication - click "Try Without Account"
 */
Cypress.Commands.add('bypassAuth', function () {
    cy.visit('/');
    cy.get('body').then(function ($body) {
        if ($body.find('[data-testid="try-without-account-btn"]').length > 0) {
            cy.get('[data-testid="try-without-account-btn"]').click();
        }
    });
});
/**
 * Verify authentication by checking Firestore database
 */
Cypress.Commands.add('verifyAuthInDatabase', function () {
    cy.window().then(function (win) {
        var keys = Object.keys(win.localStorage);
        var authKey = keys.find(function (k) { return k.startsWith('firebase:authUser'); });
        if (!authKey) {
            throw new Error('No auth user found in localStorage');
        }
        var authUser = JSON.parse(win.localStorage.getItem(authKey) || '{}');
        var userId = authUser.uid;
        // Verify user exists in Firestore
        cy.request({
            method: 'GET',
            url: "http://127.0.0.1:8081/v1/projects/demo-test-project/databases/(default)/documents/users/".concat(userId),
            failOnStatusCode: false
        }).then(function (response) {
            expect(response.status).to.eq(200);
            expect(response.body.fields.uid.stringValue).to.eq(userId);
            expect(response.body.fields.email.stringValue).to.exist;
        });
    });
});
/**
 * Get user data from Firestore database
 */
Cypress.Commands.add('getUserFromDatabase', function (userId) {
    return cy.request({
        method: 'GET',
        url: "http://127.0.0.1:8081/v1/projects/demo-test-project/databases/(default)/documents/users/".concat(userId),
        failOnStatusCode: false
    }).then(function (response) {
        var _a, _b, _c, _d, _e, _f, _g;
        if (response.status === 200) {
            // Convert Firestore format to plain object
            var fields = response.body.fields;
            return {
                uid: (_a = fields.uid) === null || _a === void 0 ? void 0 : _a.stringValue,
                email: (_b = fields.email) === null || _b === void 0 ? void 0 : _b.stringValue,
                displayName: (_c = fields.displayName) === null || _c === void 0 ? void 0 : _c.stringValue,
                photoURL: ((_d = fields.photoURL) === null || _d === void 0 ? void 0 : _d.stringValue) || null,
                fcmToken: ((_e = fields.fcmToken) === null || _e === void 0 ? void 0 : _e.stringValue) || null,
                createdAt: (_f = fields.createdAt) === null || _f === void 0 ? void 0 : _f.timestampValue,
                lastLoginAt: (_g = fields.lastLoginAt) === null || _g === void 0 ? void 0 : _g.timestampValue
            };
        }
        return null;
    });
});
/**
 * Clear all Firestore data (for cleanup)
 */
Cypress.Commands.add('clearFirestoreData', function () {
    return cy.request({
        method: 'DELETE',
        url: 'http://127.0.0.1:8081/emulator/v1/projects/demo-test-project/databases/(default)/documents',
        failOnStatusCode: false
    });
});
