// Browser-side bridge for Playwright page.evaluate(). Importing the package
// specifier directly from page.evaluate bypasses Vite's module resolver.
export { deleteDoc, doc, getDoc, setDoc, updateDoc } from 'firebase/firestore';
