import { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { doc, updateDoc, serverTimestamp } from 'firebase/firestore';
import { db } from '../services/firebase';
import { useAuth } from './AuthContext';

interface CurrencyContextType {
  currency: string;
  setCurrency: (currency: string) => void;
}

const CurrencyContext = createContext<CurrencyContextType | undefined>(undefined);

export const SUPPORTED_CURRENCIES = [
  { code: 'USD', label: 'USD ($)', symbol: '$' },
  { code: 'EUR', label: 'EUR (€)', symbol: '€' },
  { code: 'GBP', label: 'GBP (£)', symbol: '£' },
  { code: 'JPY', label: 'JPY (¥)', symbol: '¥' },
  { code: 'AUD', label: 'AUD (A$)', symbol: 'A$' },
  { code: 'CAD', label: 'CAD (C$)', symbol: 'C$' },
  { code: 'CHF', label: 'CHF (Fr)', symbol: 'Fr' },
  { code: 'CNY', label: 'CNY (¥)', symbol: '¥' },
  { code: 'KRW', label: 'KRW (₩)', symbol: '₩' },
  { code: 'INR', label: 'INR (₹)', symbol: '₹' },
  { code: 'VND', label: 'VND (₫)', symbol: '₫' },
  { code: 'THB', label: 'THB (฿)', symbol: '฿' },
  { code: 'SGD', label: 'SGD (S$)', symbol: 'S$' },
  { code: 'MYR', label: 'MYR (RM)', symbol: 'RM' },
  { code: 'NZD', label: 'NZD (NZ$)', symbol: 'NZ$' },
  { code: 'BRL', label: 'BRL (R$)', symbol: 'R$' },
  { code: 'MXN', label: 'MXN (Mex$)', symbol: 'Mex$' },
  { code: 'SEK', label: 'SEK (kr)', symbol: 'kr' },
  { code: 'NOK', label: 'NOK (kr)', symbol: 'kr' },
  { code: 'DKK', label: 'DKK (kr)', symbol: 'kr' },
];

const DEFAULT_CURRENCY = 'USD';

export function CurrencyProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();

  const [currency, setCurrencyState] = useState<string>(() => {
    const saved = localStorage.getItem('currency');
    return saved || DEFAULT_CURRENCY;
  });

  // Sync currency from user profile on login
  useEffect(() => {
    if (user?.currency && user.currency !== currency) {
      setCurrencyState(user.currency);
      localStorage.setItem('currency', user.currency);
    }
  }, [user?.currency, currency]);

  const setCurrency = async (newCurrency: string) => {
    const previousCurrency = currency;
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
        // Rollback on failure
        setCurrencyState(previousCurrency);
        localStorage.setItem('currency', previousCurrency);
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

export function useCurrency() {
  const context = useContext(CurrencyContext);
  if (context === undefined) {
    throw new Error('useCurrency must be used within a CurrencyProvider');
  }
  return context;
}
