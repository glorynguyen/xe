import { useState, useMemo } from 'react';
import { useVehicles } from '../hooks/useVehicles';
import { useMaintenanceRecords } from '../hooks/useMaintenanceRecords';
import { useReminderTypes } from '../hooks/useReminderTypes';
import { useVehicleDocuments } from '../hooks/useVehicleDocuments';
import { DOCUMENT_TYPE_META, getDaysRemaining } from '../utils/vehicleDocuments';
import { idsMatch } from '../utils/id';
import {
  getScheduledMaintenanceReminders,
  ScheduledMaintenanceReminder,
} from '../services/maintenanceSchedule';
import { generateMaintenanceCalendarIcs } from '../utils/calendarExport';
import { Page } from '../types';
import { useLanguage } from '../contexts/LanguageProvider';
import toast from 'react-hot-toast';
import { useDistanceUnit } from '../hooks/useDistanceUnit';
import '../styles/Calendar.css';
import { Button } from '../components/ui';

interface CalendarViewProps {
  onNavigate: (page: Page, vehicleId?: string, recordId?: string, reminderTypeId?: string) => void;
}

export default function CalendarView({ onNavigate }: CalendarViewProps) {
  const { vehicles, loading: vehiclesLoading } = useVehicles();
  const { maintenanceRecords, loading: recordsLoading } = useMaintenanceRecords();
  const { reminderTypes, loading: typesLoading } = useReminderTypes();
  const { documents } = useVehicleDocuments();
  const { distanceUnit } = useDistanceUnit();
  const { t, locale } = useLanguage();

  const [currentDate, setCurrentDate] = useState(() => new Date());
  const [selectedDateStr, setSelectedDateStr] = useState<string | null>(null);

  const currentYear = currentDate.getFullYear();
  const currentMonth = currentDate.getMonth(); // 0-indexed

  // Calculate all upcoming/overdue reminders across all vehicles
  const allReminders = useMemo(() => {
    if (vehiclesLoading || recordsLoading || typesLoading) return [];
    return getScheduledMaintenanceReminders(vehicles, maintenanceRecords, reminderTypes);
  }, [vehicles, maintenanceRecords, reminderTypes, vehiclesLoading, recordsLoading, typesLoading]);

  // Generate calendar days for currentMonth
  const calendarCells = useMemo(() => {
    const firstDayIndex = new Date(currentYear, currentMonth, 1).getDay();
    const daysInMonth = new Date(currentYear, currentMonth + 1, 0).getDate();
    const cells = [];

    // Prev month padding days
    const prevMonthDays = new Date(currentYear, currentMonth, 0).getDate();
    for (let i = firstDayIndex - 1; i >= 0; i--) {
      const day = prevMonthDays - i;
      const month = currentMonth === 0 ? 11 : currentMonth - 1;
      const year = currentMonth === 0 ? currentYear - 1 : currentYear;
      cells.push({
        day,
        month,
        year,
        isPadding: true,
        dateKey: `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
      });
    }

    // Current month days
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({
        day: d,
        month: currentMonth,
        year: currentYear,
        isPadding: false,
        dateKey: `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
      });
    }

    // Next month padding days to fill grid of 7 columns
    const totalSlots = cells.length;
    const remainingSlots = (7 - (totalSlots % 7)) % 7;
    for (let d = 1; d <= remainingSlots; d++) {
      const month = currentMonth === 11 ? 0 : currentMonth + 1;
      const year = currentMonth === 11 ? currentYear + 1 : currentYear;
      cells.push({
        day: d,
        month,
        year,
        isPadding: true,
        dateKey: `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
      });
    }

    return cells;
  }, [currentYear, currentMonth]);

  // Map reminders to date strings
  const remindersByDate = useMemo(() => {
    const map: { [dateKey: string]: ScheduledMaintenanceReminder[] } = {};
    allReminders.forEach((reminder) => {
      const dateKey = `${reminder.dueDate.getFullYear()}-${String(reminder.dueDate.getMonth() + 1).padStart(2, '0')}-${String(reminder.dueDate.getDate()).padStart(2, '0')}`;
      if (!map[dateKey]) map[dateKey] = [];
      map[dateKey].push(reminder);
    });
    return map;
  }, [allReminders]);

  // Map document expiry dates to date strings (parallel overlay to maintenance).
  const documentsByDate = useMemo(() => {
    const map: { [dateKey: string]: typeof documents } = {};
    documents.forEach((doc) => {
      const expiry = new Date(doc.expiryDate);
      const dateKey = `${expiry.getFullYear()}-${String(expiry.getMonth() + 1).padStart(2, '0')}-${String(expiry.getDate()).padStart(2, '0')}`;
      if (!map[dateKey]) map[dateKey] = [];
      map[dateKey].push(doc);
    });
    return map;
  }, [documents]);

  const documentVehicleName = (vehicleId: string) =>
    vehicles.find((vehicle) => idsMatch(vehicle.id, vehicleId))?.nickname ?? 'Unknown vehicle';

  // Navigate calendar months
  const handlePrevMonth = () => {
    setCurrentDate(new Date(currentYear, currentMonth - 1, 1));
    setSelectedDateStr(null);
  };

  const handleNextMonth = () => {
    setCurrentDate(new Date(currentYear, currentMonth + 1, 1));
    setSelectedDateStr(null);
  };

  const handleToday = () => {
    setCurrentDate(new Date());
    setSelectedDateStr(null);
  };

  const handleExportCalendar = () => {
    if (allReminders.length === 0) {
      toast.error(t('noScheduledRemindersExport'));
      return;
    }

    try {
      const icsContent = generateMaintenanceCalendarIcs(allReminders, new Date(), distanceUnit);
      const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      const timestamp = new Date().toISOString().split('T')[0];

      link.href = url;
      link.download = `maintenance-schedule-${timestamp}.ics`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(url);

      toast.success(t('calendarExported'));
    } catch (error) {
      console.error('Calendar export error:', error);
      toast.error(t('calendarExportFailed'));
    }
  };

  // Get selected day info
  const selectedDayReminders = useMemo(() => {
    if (!selectedDateStr) return [];
    return remindersByDate[selectedDateStr] || [];
  }, [selectedDateStr, remindersByDate]);

  // Get current month overall reminders
  const currentMonthReminders = useMemo(() => {
    return allReminders
      .filter((reminder) => {
        const reminderMonth = reminder.dueDate.getMonth();
        const reminderYear = reminder.dueDate.getFullYear();
        return reminderMonth === currentMonth && reminderYear === currentYear;
      })
      .sort((a, b) => a.dueDate.getTime() - b.dueDate.getTime());
  }, [allReminders, currentMonth, currentYear]);

  const selectedDayDocuments = useMemo(() => {
    if (!selectedDateStr) return [];
    return documentsByDate[selectedDateStr] || [];
  }, [selectedDateStr, documentsByDate]);

  const currentMonthDocuments = useMemo(() => {
    return documents
      .filter((doc) => {
        const expiry = new Date(doc.expiryDate);
        return expiry.getMonth() === currentMonth && expiry.getFullYear() === currentYear;
      })
      .sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime());
  }, [documents, currentMonth, currentYear]);

  const visibleDocuments = selectedDateStr ? selectedDayDocuments : currentMonthDocuments;

  const monthNames = Array.from({ length: 12 }, (_, month) =>
    new Intl.DateTimeFormat(locale, { month: 'long' }).format(new Date(currentYear, month, 1)),
  );
  const weekdayNames = Array.from({ length: 7 }, (_, day) =>
    new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(new Date(2021, 7, 1 + day)),
  );

  const isLoading = vehiclesLoading || recordsLoading || typesLoading;

  return (
    <div className="calendar-view-container">
      <header className="calendar-header">
        <Button
          variant="ghost"
          size="sm"
          className="back-btn"
          onClick={() => onNavigate('dashboard')}
          aria-label={t('backToDashboard')}
        >
          ← {t('back')}
        </Button>
        <h1>{t('maintenanceSchedule')}</h1>
        <Button
          variant="primary"
          size="sm"
          className="calendar-export-btn"
          onClick={handleExportCalendar}
          disabled={isLoading || allReminders.length === 0}
        >
          {t('exportCalendar')}
        </Button>
      </header>

      <div className="calendar-controls">
        <Button
          variant="ghost"
          size="sm"
          className="month-nav-btn"
          onClick={handlePrevMonth}
          aria-label={t('previousMonth')}
        >
          ◀
        </Button>
        <h2>
          {monthNames[currentMonth]} {currentYear}
        </h2>
        <Button
          variant="ghost"
          size="sm"
          className="month-nav-btn"
          onClick={handleNextMonth}
          aria-label={t('nextMonth')}
        >
          ▶
        </Button>
        <Button variant="secondary" size="sm" className="today-btn" onClick={handleToday}>
          {t('today')}
        </Button>
      </div>

      {isLoading ? (
        <div className="calendar-loading">
          <div className="spinner"></div>
          <p>{t('loadingMaintenanceSchedule')}</p>
        </div>
      ) : (
        <>
          {/* Calendar Grid */}
          <div className="calendar-card">
            <div className="weekday-header">
              {weekdayNames.map((name) => (
                <div key={name} className="weekday-name">
                  {name}
                </div>
              ))}
            </div>

            <div className="calendar-grid">
              {calendarCells.map((cell) => {
                const dayReminders = remindersByDate[cell.dateKey] || [];
                const dayDocuments = documentsByDate[cell.dateKey] || [];
                const isSelected = selectedDateStr === cell.dateKey;
                const today = new Date();
                const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
                const isToday = cell.dateKey === todayKey;

                return (
                  <div
                    key={cell.dateKey}
                    className={`calendar-cell ${cell.isPadding ? 'padding-day' : ''} ${isSelected ? 'selected-day' : ''} ${isToday ? 'today-day' : ''}`}
                    onClick={() => setSelectedDateStr(isSelected ? null : cell.dateKey)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedDateStr(isSelected ? null : cell.dateKey);
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    aria-label={`${t('day').replace(/^./, (letter) => letter.toUpperCase())} ${cell.day}, ${dayReminders.length} ${t('reminders')}`}
                  >
                    <span className="day-number">{cell.day}</span>
                    <div className="day-badges-container">
                      {dayDocuments.map((doc) => {
                        const daysRemaining = getDaysRemaining(doc);
                        const statusClass =
                          daysRemaining < 0 ? 'status-overdue' : 'status-upcoming';
                        return (
                          <div
                            key={`doc-${doc.id}`}
                            className={`day-badge ${statusClass}`}
                            title={`${documentVehicleName(doc.vehicleId)}: ${doc.title} expires`}
                          >
                            <span className="badge-icon">{DOCUMENT_TYPE_META[doc.type].icon}</span>
                            <span className="badge-text">{doc.title}</span>
                          </div>
                        );
                      })}
                      {dayReminders.map((reminder, idx) => {
                        let statusClass = 'status-future';
                        if (reminder.isOverdue) statusClass = 'status-overdue';
                        else if (reminder.isUpcoming) statusClass = 'status-upcoming';

                        return (
                          <div
                            key={idx}
                            className={`day-badge ${statusClass}`}
                            title={`${reminder.vehicle.nickname}: ${reminder.reminderType.name}`}
                          >
                            <span className="badge-icon">{reminder.reminderType.icon}</span>
                            <span className="badge-text">{reminder.vehicle.nickname}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Details Panel */}
          <div className="schedule-details-panel">
            <h3>
              {selectedDateStr ? (
                (() => {
                  const [year, month, day] = selectedDateStr.split('-').map(Number);
                  const displayDate = new Date(year, month - 1, day);
                  return (
                    <>
                      {t('remindersFor')}{' '}
                      {displayDate.toLocaleDateString(locale, {
                        weekday: 'long',
                        month: 'long',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </>
                  );
                })()
              ) : (
                <>
                  {t('dueIn')} {monthNames[currentMonth]} {currentYear}
                </>
              )}
            </h3>

            <div className="schedule-list">
              {visibleDocuments.map((doc) => {
                const daysRemaining = getDaysRemaining(doc);
                let statusLabel: string;
                let statusClass: string;
                if (daysRemaining < 0) {
                  statusLabel = t('expiredDaysAgo').replace('{days}', String(Math.abs(daysRemaining)));
                  statusClass = 'overdue';
                } else if (daysRemaining === 0) {
                  statusLabel = t('expiresToday');
                  statusClass = 'due-now';
                } else {
                  statusLabel = t('expiresInDays').replace('{days}', String(daysRemaining));
                  statusClass = daysRemaining <= 30 ? 'upcoming' : 'future';
                }

                return (
                  <div
                    key={`doc-${doc.id}`}
                    className="schedule-item-card"
                    data-testid="schedule-document"
                  >
                    <div className="schedule-item-icon">{DOCUMENT_TYPE_META[doc.type].icon}</div>
                    <div className="schedule-item-info">
                      <h4>{doc.title}</h4>
                      <span className="vehicle-name-label">
                        {t('vehicleLabel')} <strong>{documentVehicleName(doc.vehicleId)}</strong>
                      </span>
                      <div className="schedule-meta">
                        <span className="due-date-label">
                          {t('expires')}{' '}
                          {new Date(doc.expiryDate).toLocaleDateString(locale, {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          })}
                        </span>
                        <span className={`status-badge ${statusClass}`}>{statusLabel}</span>
                      </div>
                    </div>
                    <div className="schedule-actions">
                      <Button
                        variant="secondary"
                        size="sm"
                        className="btn-secondary-sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          onNavigate('vehicle-documents', doc.vehicleId);
                        }}
                      >
                        {t('view')}
                      </Button>
                    </div>
                  </div>
                );
              })}
              {(selectedDateStr ? selectedDayReminders : currentMonthReminders).length === 0 &&
              visibleDocuments.length === 0 ? (
                <div className="empty-schedule">
                  <p>
                    {selectedDateStr ? t('noItemsScheduledDay') : t('noItemsScheduledMonth')}
                  </p>
                </div>
              ) : (
                (selectedDateStr ? selectedDayReminders : currentMonthReminders).map(
                  (reminder, index) => {
                    let statusLabel: string;
                    let statusClass: string;

                    if (reminder.isOverdue) {
                      statusLabel = t('overdueByDays').replace('{days}', String(Math.abs(reminder.daysRemaining)));
                      statusClass = 'overdue';
                    } else if (reminder.daysRemaining === 0) {
                      statusLabel = t('dueToday');
                      statusClass = 'due-now';
                    } else {
                      statusLabel = t('dueInDays').replace('{days}', String(reminder.daysRemaining));
                      statusClass = reminder.isUpcoming ? 'upcoming' : 'future';
                    }

                    return (
                      <div key={index} className="schedule-item-card" data-testid="schedule-item">
                        <div className="schedule-item-icon">{reminder.reminderType.icon}</div>
                        <div className="schedule-item-info">
                          <h4>{reminder.reminderType.name}</h4>
                          <span className="vehicle-name-label">
                            Vehicle: <strong>{reminder.vehicle.nickname}</strong>
                          </span>
                          <div className="schedule-meta">
                            <span className="due-date-label">
                              Date:{' '}
                              {reminder.dueDate.toLocaleDateString(locale, {
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric',
                              })}
                            </span>
                            <span className={`status-badge ${statusClass}`}>{statusLabel}</span>
                          </div>
                        </div>
                        <div className="schedule-actions">
                          <Button
                            variant="primary"
                            size="sm"
                            className="btn-primary-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              onNavigate(
                                'add-maintenance-record',
                                reminder.vehicle.id,
                                undefined,
                                reminder.reminderType.id,
                              );
                            }}
                          >
                            {`+ ${t('record')}`}
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            className="btn-secondary-sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              onNavigate('vehicle-detail', reminder.vehicle.id);
                            }}
                          >
                            {t('viewDetail')}
                          </Button>
                        </div>
                      </div>
                    );
                  },
                )
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
