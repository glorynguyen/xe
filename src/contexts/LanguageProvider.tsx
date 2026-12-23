import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Language = 'vi' | 'en' | 'th' | 'id';
export type AvailableLanguage = 'vi' | 'en';

const STORAGE_KEY = 'xe.language';
const AVAILABLE_LANGUAGES: AvailableLanguage[] = ['vi', 'en'];

const translations = {
  vi: {
    language: 'Ngôn ngữ',
    vietnamese: 'Tiếng Việt',
    english: 'English',
    theme: 'Giao diện',
    light: 'Sáng',
    dark: 'Tối',
    auto: 'Tự động',
    distance: 'Khoảng cách',
    currency: 'Tiền tệ',
    today: 'Hôm nay',
    manageReminderTypes: 'Quản lý loại nhắc nhở',
    scheduleCalendar: 'Lịch bảo dưỡng',
    costAnalytics: 'Phân tích chi phí',
    totalCostOwnership: 'Tổng chi phí sở hữu',
    warrantyCenter: 'Trung tâm bảo hành',
    serviceProviders: 'Đơn vị dịch vụ',
    fuelTracker: 'Theo dõi nhiên liệu',
    partsInventory: 'Kho phụ tùng',
    vehicleDocuments: 'Giấy tờ xe',
    notifications: 'Thông báo',
    exportData: 'Xuất dữ liệu',
    adminDashboard: 'Bảng điều khiển quản trị',
    supportDevelopment: 'Ủng hộ phát triển',
    sendFeedback: 'Gửi phản hồi',
    signOut: 'Đăng xuất',
    moreOptions: 'Tùy chọn khác',
    closeMenu: 'Đóng menu',
    preTripInspection: 'Kiểm tra xe trước chuyến đi',
    maintenanceTemplates: 'Mẫu bảo dưỡng',
    reminderTypes: 'Loại nhắc nhở',
    about: 'Về OilReminder',
    garage: 'Gara',
    log: 'Ghi nhận',
    insights: 'Thống kê',
    more: 'Thêm',
    mainNavigation: 'Điều hướng chính',
    settingsMenu: 'Menu cài đặt',
    greetingMorning: 'Chào buổi sáng',
    greetingAfternoon: 'Chào buổi chiều',
    greetingEvening: 'Chào buổi tối',
    checkingDue: 'Đang kiểm tra các hạng mục đến hạn...',
    addFirstVehicle: 'Hãy thêm chiếc xe đầu tiên',
    addVehicleHint: 'Ứng dụng sẽ nhắc bạn cần làm gì và khi nào — không cần bảng tính.',
    addVehicle: 'Thêm xe',
    allCaughtUp: 'Bạn đã cập nhật đầy đủ',
    nothingDue: 'Hiện chưa có hạng mục nào đến hạn. Chúng tôi sẽ thông báo khi có việc cần làm.',
    overdue: 'Quá hạn',
    dueSoon: 'Sắp đến hạn',
    odometerCheckIn: 'Cập nhật công-tơ-mét',
    freshReadingHint: 'Số liệu mới giúp tính ngày bảo dưỡng chính xác hơn.',
    itemsNeedAttention: 'hạng mục cần chú ý',
    due: 'đến hạn',
    onTrack: 'đúng lịch',
    showAgain: 'Hiển thị lại',
    goToGarage: 'Đến Gara',
  },
  en: {
    language: 'Language',
    vietnamese: 'Tiếng Việt',
    english: 'English',
    theme: 'Theme',
    light: 'Light',
    dark: 'Dark',
    auto: 'Auto',
    distance: 'Distance',
    currency: 'Currency',
    today: 'Today',
    manageReminderTypes: 'Manage Reminder Types',
    scheduleCalendar: 'Schedule Calendar',
    costAnalytics: 'Cost Analytics',
    totalCostOwnership: 'Total Cost of Ownership',
    warrantyCenter: 'Warranty Center',
    serviceProviders: 'Service Providers',
    fuelTracker: 'Fuel Tracker',
    partsInventory: 'Parts Inventory',
    vehicleDocuments: 'Vehicle Documents',
    notifications: 'Notifications',
    exportData: 'Export Data',
    adminDashboard: 'Admin Dashboard',
    supportDevelopment: 'Support Development',
    sendFeedback: 'Send Feedback',
    signOut: 'Sign Out',
    moreOptions: 'More Options',
    closeMenu: 'Close menu',
    preTripInspection: 'Pre-Trip Inspection',
    maintenanceTemplates: 'Maintenance Templates',
    reminderTypes: 'Reminder Types',
    about: 'About OilReminder',
    garage: 'Garage',
    log: 'Log',
    insights: 'Insights',
    more: 'More',
    mainNavigation: 'Main',
    settingsMenu: 'Settings Menu',
    greetingMorning: 'Good morning',
    greetingAfternoon: 'Good afternoon',
    greetingEvening: 'Good evening',
    checkingDue: "Checking what's due...",
    addFirstVehicle: "Let's add your first vehicle",
    addVehicleHint: "We'll tell you what needs doing and when — no spreadsheets required.",
    addVehicle: 'Add vehicle',
    allCaughtUp: "You're all caught up",
    nothingDue: "Nothing is due right now. We'll let you know when something comes up.",
    overdue: 'Overdue',
    dueSoon: 'Due soon',
    odometerCheckIn: 'Odometer check-in',
    freshReadingHint: 'A fresh reading keeps your due dates accurate.',
    itemsNeedAttention: 'items need attention',
    due: 'due',
    onTrack: 'on track',
    showAgain: 'Show again',
    goToGarage: 'Go to Garage',
  },
} as const;

type TranslationKey = keyof typeof translations.en;

interface LanguageContextValue {
  language: AvailableLanguage;
  setLanguage: (language: AvailableLanguage) => void;
  locale: string;
  t: (key: TranslationKey) => string;
}

const LanguageContext = createContext<LanguageContextValue>({
  language: 'en',
  setLanguage: () => undefined,
  locale: 'en-US',
  t: (key) => translations.en[key],
});

function detectLanguage(): AvailableLanguage {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && AVAILABLE_LANGUAGES.includes(saved as AvailableLanguage)) return saved as AvailableLanguage;
  } catch {
    // Storage can be unavailable in private browsing; use the browser preference instead.
  }

  const browserLanguages = typeof navigator === 'undefined' ? [] : navigator.languages;
  const browserLanguage = browserLanguages?.[0] || (typeof navigator === 'undefined' ? '' : navigator.language);
  return browserLanguage.toLowerCase().startsWith('vi') ? 'vi' : 'en';
}

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<AvailableLanguage>(detectLanguage);

  const setLanguage = useCallback((nextLanguage: AvailableLanguage) => {
    if (!AVAILABLE_LANGUAGES.includes(nextLanguage)) return;
    setLanguageState(nextLanguage);
    try {
      localStorage.setItem(STORAGE_KEY, nextLanguage);
    } catch {
      // Keep the in-memory selection even when storage is unavailable.
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
  }, [language]);

  const value = useMemo<LanguageContextValue>(
    () => ({
      language,
      setLanguage,
      locale: language === 'vi' ? 'vi-VN' : 'en-US',
      t: (key) => translations[language][key],
    }),
    [language, setLanguage],
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export function useLanguage() {
  return useContext(LanguageContext);
}
