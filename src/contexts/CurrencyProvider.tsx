import { useState, useEffect, useRef, ReactNode } from 'react';
import { doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../services/firebase';
import { useAuth } from './AuthContext';
import { CurrencyContext } from './CurrencyContext';

const DEFAULT_CURRENCY = 'USD';

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const { user, profile, profileStatus } = useAuth();
  const profileCurrency = profileStatus === 'ready' ? profile?.currency : undefined;

  const [currency, setCurrencyState] = useState<string>(() => {
    const saved = localStorage.getItem('currency');
    return saved || DEFAULT_CURRENCY;
  });

  const latestCurrencyRef = useRef(currency);

  // Sync currency from user profile on login during render
  const [prevUserCurrency, setPrevUserCurrency] = useState<string | null>(null);
  if (profileCurrency && profileCurrency !== prevUserCurrency) {
    setPrevUserCurrency(profileCurrency);
    if (profileCurrency !== currency) {
      setCurrencyState(profileCurrency);
      localStorage.setItem('currency', profileCurrency);
    }
  }

  useEffect(() => {
    latestCurrencyRef.current = currency;
  }, [currency]);

  const setCurrency = async (newCurrency: string) => {
    const previousCurrency = currency;
    latestCurrencyRef.current = newCurrency;
    setCurrencyState(newCurrency);
    localStorage.setItem('currency', newCurrency);

    // Persist to Firestore if logged in
    if (user?.uid) {
      try {
        await updateDoc(doc(db, 'users', user.uid), {
          currency: newCurrency,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        if (latestCurrencyRef.current === newCurrency) {
          setCurrencyState(previousCurrency);
          localStorage.setItem('currency', previousCurrency);
          latestCurrencyRef.current = previousCurrency;
        }
        console.error('Failed to save currency preference:', error);
      }
    }
  };

  return (
    <CurrencyContext.Provider value={{ currency, setCurrency }}>
      {children}
    </CurrencyContext.Provider>
  );
}
