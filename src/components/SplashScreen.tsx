import { useEffect, useState } from 'react';

export default function SplashScreen() {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(false), 1500);
    return () => clearTimeout(timer);
  }, []);

  if (!visible) return null;

  return (
    <div className="splash-screen">
      <div className="splash-content">
        <div className="splash-icon">🔧</div>
        <h1 className="splash-title">OilReminder</h1>
        <p className="splash-subtitle">Car Maintenance Tracker</p>
        <div className="splash-loader"></div>
      </div>
    </div>
  );
}
