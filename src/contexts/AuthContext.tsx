import { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import {
  signInWithPopup,
  signOut as firebaseSignOut,
  onAuthStateChanged,
  User as FirebaseUser,
} from 'firebase/auth';
import {
  doc,
  setDoc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  Timestamp,
  FieldValue,
  DocumentData,
} from 'firebase/firestore';
import { auth, googleProvider, db, requestNotificationPermission } from '../services/firebase';
import { AuthUser, ProfileStatus, UserProfile } from '../types';
import { advanceAuthSessionGeneration, getAuthSessionGeneration } from '../services/authSession';

interface AuthContextType {
  /** Auth identity only. Stays the same object for the whole sign-in session. */
  user: AuthUser | null;
  /** Live copy of `users/{uid}`. Only trust it when `profileStatus === 'ready'`. */
  profile: UserProfile | null;
  profileStatus: ProfileStatus;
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

function toAuthUser(firebaseUser: FirebaseUser): AuthUser {
  return {
    uid: firebaseUser.uid,
    email: firebaseUser.email,
    displayName: firebaseUser.displayName,
    photoURL: firebaseUser.photoURL,
  };
}

// `lastActiveAt` is deliberately not mapped: it's written on every startup (local estimate, then
// server value) and nothing reads it here, so exposing it would re-render every useAuth consumer twice.
function toProfile(data: DocumentData | undefined): UserProfile {
  return {
    fcmToken: data?.fcmToken || null,
    notificationsEnabled:
      typeof data?.notificationsEnabled === 'boolean' ? data.notificationsEnabled : undefined,
    currency: data?.currency || undefined,
    distanceUnit:
      data?.distanceUnit === 'km' || data?.distanceUnit === 'mi' ? data.distanceUnit : undefined,
    role: data?.role || 'user',
    createdAt: data?.createdAt instanceof Timestamp ? data.createdAt.toDate() : undefined,
  };
}

function sameProfile(a: UserProfile, b: UserProfile): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)] as (keyof UserProfile)[]);
  for (const key of keys) {
    const x = a[key];
    const y = b[key];
    if (x instanceof Date && y instanceof Date) {
      if (x.getTime() !== y.getTime()) return false;
    } else if (x !== y) {
      return false;
    }
  }
  return true;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [profileStatus, setProfileStatus] = useState<ProfileStatus>('idle');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let unsubscribeProfile: (() => void) | undefined;

    const unsubscribeAuth = onAuthStateChanged(auth, (firebaseUser) => {
      // Fence every auth transition, including sign-out/sign-in with the same UID.
      const sessionGeneration = advanceAuthSessionGeneration();
      const isCurrentSession = () => sessionGeneration === getAuthSessionGeneration();
      // Drop the previous user's listener. The generation guard also rejects callbacks
      // that were already queued by the SDK before unsubscribe took effect.
      unsubscribeProfile?.();
      unsubscribeProfile = undefined;

      if (!firebaseUser) {
        setUser(null);
        setProfile(null);
        setProfileStatus('idle');
        setLoading(false);
        return;
      }

      const userRef = doc(db, 'users', firebaseUser.uid);
      let lastActiveWritten = false;

      setUser(toAuthUser(firebaseUser));
      setProfile(null);
      setProfileStatus('loading');
      // Don't block the app on the profile; consumers gate on `profileStatus` instead.
      setLoading(false);

      unsubscribeProfile = onSnapshot(
        userRef,
        // Without this, the server confirming a still-missing doc (only `fromCache` flips) is never
        // delivered after a cached "missing" snapshot, leaving the profile stuck in 'loading'.
        { includeMetadataChanges: true },
        (snapshot) => {
          if (!isCurrentSession()) return;

          // Offline with nothing cached: absence isn't confirmed yet, so this isn't a new user.
          if (!snapshot.exists() && snapshot.metadata.fromCache) return;

          // 'estimate' keeps pending serverTimestamp() fields as local dates instead of null.
          const next = toProfile(snapshot.data({ serverTimestamps: 'estimate' }));
          // Metadata-only snapshots (fromCache / hasPendingWrites flips) repeat the same data;
          // keep the existing object so consumers aren't re-rendered.
          setProfile((prev) => (prev && sameProfile(prev, next) ? prev : next));
          setProfileStatus('ready');

          // Written only once the profile is known: a merge write against an empty cache would
          // otherwise surface as a cached document containing nothing but `lastActiveAt`.
          if (!lastActiveWritten) {
            lastActiveWritten = true;
            setDoc(userRef, { lastActiveAt: serverTimestamp() }, { merge: true }).catch((error) =>
              console.error('Error updating lastActiveAt:', error),
            );
          }
        },
        (error) => {
          if (!isCurrentSession()) return;

          // The listener is terminated after an error (e.g. permission-denied); it won't retry.
          console.error('Error loading user profile:', error);
          setProfileStatus('error');
        },
      );
    });

    return () => {
      unsubscribeProfile?.();
      unsubscribeAuth();
    };
  }, []);

  const signInWithGoogle = async () => {
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const fcmToken = await requestNotificationPermission();

      // Save user data to Firestore
      const userRef = doc(db, 'users', result.user.uid);
      const userDoc = await getDoc(userRef);

      // lastActiveAt is written by the profile listener once the profile is known.
      const userData: Record<string, string | null | FieldValue> = {
        email: result.user.email,
        displayName: result.user.displayName,
        photoURL: result.user.photoURL,
        fcmToken: fcmToken,
        updatedAt: serverTimestamp(),
      };

      // The profile listener may have already created a partial doc (e.g. only
      // lastActiveAt), so check for the fields themselves rather than doc existence.
      const existingData = userDoc.exists() ? userDoc.data() : undefined;

      if (!existingData?.createdAt) {
        userData.createdAt = serverTimestamp();
      }
      if (!existingData?.role) {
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
    profile,
    profileStatus,
    loading,
    signInWithGoogle,
    signOut,
  };

  return <AuthContext.Provider value={value}> {children} </AuthContext.Provider>;
}
