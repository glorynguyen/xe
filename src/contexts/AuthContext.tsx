import { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import {
    signInWithPopup,
    signOut as firebaseSignOut,
    onAuthStateChanged,
    User as FirebaseUser
} from 'firebase/auth';
import { doc, setDoc, getDoc, serverTimestamp, Timestamp, FieldValue } from 'firebase/firestore';
import { auth, googleProvider, db, requestNotificationPermission } from '../services/firebase';
import { User } from '../types';

interface AuthContextType {
    user: User | null;
    loading: boolean;
    signInWithGoogle: () => Promise<void>;
    signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
    const context = useContext(AuthContext);
    if (!context) {
        throw new Error('useAuth must be used within AuthProvider');
    }
    return context;
}

export function AuthProvider({ children }: { children: ReactNode }) {
    const [user, setUser] = useState<User | null>(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
            if (firebaseUser) {
                // eslint-disable-next-line react-hooks/immutability
                const userData = await getUserData(firebaseUser);
                setUser(userData);

                // Update lastActiveAt whenever user logs in or session is restored
                await setDoc(doc(db, 'users', firebaseUser.uid), {
                    lastActiveAt: serverTimestamp()
                }, { merge: true });
            } else {
                setUser(null);
            }
            setLoading(false);
        });

        return unsubscribe;
    }, []);

    const getUserData = async (firebaseUser: FirebaseUser): Promise<User> => {
        const userDoc = await getDoc(doc(db, 'users', firebaseUser.uid));
        const userData = userDoc.data();

        console.log("userData?.role", userData?.role)

        return {
            uid: firebaseUser.uid,
            email: firebaseUser.email,
            displayName: firebaseUser.displayName,
            photoURL: firebaseUser.photoURL,
            fcmToken: userData?.fcmToken || null,
            currency: userData?.currency || undefined,
            role: userData?.role || 'user',
            createdAt: userData?.createdAt instanceof Timestamp ? userData.createdAt.toDate() : undefined,
            lastActiveAt: userData?.lastActiveAt instanceof Timestamp ? userData.lastActiveAt.toDate() : undefined
        };
    };

    const signInWithGoogle = async () => {
        try {
            const result = await signInWithPopup(auth, googleProvider);
            const fcmToken = await requestNotificationPermission();

            // Save user data to Firestore
            const userRef = doc(db, 'users', result.user.uid);
            const userDoc = await getDoc(userRef);

            const userData: Record<string, string | null | FieldValue> = {
                email: result.user.email,
                displayName: result.user.displayName,
                photoURL: result.user.photoURL,
                fcmToken: fcmToken,
                lastActiveAt: serverTimestamp(),
                updatedAt: serverTimestamp()
            };

            // Set createdAt only if it's a new user
            if (!userDoc.exists()) {
                userData.createdAt = serverTimestamp();
                userData.role = 'user';
            }

            await setDoc(userRef, userData, { merge: true });
        } catch (error) {
            console.error('Error signing in:', error);
            throw error;
        }
    };

    const signOut = async () => {
        try {
            await firebaseSignOut(auth);
        } catch (error) {
            console.error('Error signing out:', error);
            throw error;
        }
    };

    const value = {
        user,
        loading,
        signInWithGoogle,
        signOut
    };

    return <AuthContext.Provider value={ value }> { children } </AuthContext.Provider>;
}