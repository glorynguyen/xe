import { useState } from 'react';
import type { MaintenanceRecord, ReceiptPhotoRef } from '../types';
import {
  validateDate,
  validateOdometer,
  validateCost,
  validateOptionalDate,
  validateOptionalOdometer,
  ValidationError,
} from '../utils/validation';

const todayForInput = () => new Date().toISOString().split('T')[0];

const formatDateForInput = (date: Date) => date.toISOString().split('T')[0];

const formatOptionalDateForInput = (date?: Date) => (date ? formatDateForInput(date) : '');

/** Initial values for the shared maintenance form fields. */
export interface MaintenanceFormInitial {
  date?: string;
  odometer?: string;
  cost?: string;
  serviceProviderName?: string;
  serviceProviderPhone?: string;
  serviceProviderAddress?: string;
  warrantyUntilDate?: string;
  warrantyUntilOdometer?: string;
  notes?: string;
  reminderTypeId?: string;
  receiptPhotos?: ReceiptPhotoRef[];
}

/** Service provider details used by quick-fill / suggestion helpers. */
export interface MaintenanceProviderDetails {
  name?: string;
  phone?: string;
  address?: string;
}

/** Validated, parsed values shared by add and edit flows. */
export interface ValidatedMaintenanceFields {
  reminderTypeId: string;
  date: Date;
  odometer: number;
  cost?: number;
  warrantyUntilDate?: Date;
  warrantyUntilOdometer?: number;
}

interface BuildPayloadOptions {
  /** Currency to attach when a cost is present. */
  currency: string;
  /**
   * `'always'` includes the receiptPhotos key even when empty (edit flow, to allow clearing).
   * `'whenPresent'` omits the key when there are no photos (add flow).
   */
  receiptPhotos: 'always' | 'whenPresent';
}

/** The payload fields common to creating and updating a maintenance record. */
export type MaintenanceRecordPayload = Pick<
  MaintenanceRecord,
  | 'reminderTypeId'
  | 'date'
  | 'odometer'
  | 'cost'
  | 'currency'
  | 'serviceProviderName'
  | 'serviceProviderPhone'
  | 'serviceProviderAddress'
  | 'warrantyUntilDate'
  | 'warrantyUntilOdometer'
  | 'receiptPhotos'
  | 'notes'
>;

export interface MaintenanceForm {
  // Field values
  date: string;
  odometer: string;
  cost: string;
  serviceProviderName: string;
  serviceProviderPhone: string;
  serviceProviderAddress: string;
  warrantyUntilDate: string;
  warrantyUntilOdometer: string;
  notes: string;
  reminderTypeId: string;
  receiptPhotos: ReceiptPhotoRef[];

  // Field setters
  setDate: (value: string) => void;
  setOdometer: (value: string) => void;
  setCost: (value: string) => void;
  setServiceProviderName: (value: string) => void;
  setServiceProviderPhone: (value: string) => void;
  setServiceProviderAddress: (value: string) => void;
  setWarrantyUntilDate: (value: string) => void;
  setWarrantyUntilOdometer: (value: string) => void;
  setNotes: (value: string) => void;
  setReminderTypeId: (value: string) => void;
  setReceiptPhotos: (value: ReceiptPhotoRef[]) => void;

  // Shared UI state
  capReason: 'vehicle-cap' | 'total-cap' | null;
  setCapReason: (value: 'vehicle-cap' | 'total-cap' | null) => void;
  loading: boolean;
  setLoading: (value: boolean) => void;
  error: string | null;
  setError: (value: string | null) => void;

  /** Replace every field from an existing record (edit flow). */
  applyRecord: (record: MaintenanceRecord) => void;
  /** Fill service provider fields from a known provider / previous record. */
  applyProviderDetails: (details: MaintenanceProviderDetails) => void;
  /** Validate and parse the shared fields, throwing `ValidationError` on failure. */
  validate: () => ValidatedMaintenanceFields;
  /** Build the record payload shared by add/edit from validated values. */
  buildPayload: (
    validated: ValidatedMaintenanceFields,
    options: BuildPayloadOptions,
  ) => MaintenanceRecordPayload;
}

/**
 * Shared state, validation, and payload assembly for the add/edit maintenance
 * record forms. Flow-specific behaviour (provider suggestions, decreasing
 * odometer checks, navigation) stays in the consuming page.
 */
export function useMaintenanceForm(initial?: MaintenanceFormInitial): MaintenanceForm {
  const [date, setDate] = useState(initial?.date ?? todayForInput());
  const [odometer, setOdometer] = useState(initial?.odometer ?? '');
  const [cost, setCost] = useState(initial?.cost ?? '');
  const [serviceProviderName, setServiceProviderName] = useState(
    initial?.serviceProviderName ?? '',
  );
  const [serviceProviderPhone, setServiceProviderPhone] = useState(
    initial?.serviceProviderPhone ?? '',
  );
  const [serviceProviderAddress, setServiceProviderAddress] = useState(
    initial?.serviceProviderAddress ?? '',
  );
  const [warrantyUntilDate, setWarrantyUntilDate] = useState(initial?.warrantyUntilDate ?? '');
  const [warrantyUntilOdometer, setWarrantyUntilOdometer] = useState(
    initial?.warrantyUntilOdometer ?? '',
  );
  const [notes, setNotes] = useState(initial?.notes ?? '');
  const [reminderTypeId, setReminderTypeId] = useState(initial?.reminderTypeId ?? '');
  const [receiptPhotos, setReceiptPhotos] = useState<ReceiptPhotoRef[]>(
    initial?.receiptPhotos ?? [],
  );
  const [capReason, setCapReason] = useState<'vehicle-cap' | 'total-cap' | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const applyRecord = (record: MaintenanceRecord) => {
    setDate(formatDateForInput(record.date));
    setOdometer(record.odometer.toString());
    setCost(record.cost?.toString() || '');
    setServiceProviderName(record.serviceProviderName || '');
    setServiceProviderPhone(record.serviceProviderPhone || '');
    setServiceProviderAddress(record.serviceProviderAddress || '');
    setWarrantyUntilDate(formatOptionalDateForInput(record.warrantyUntilDate));
    setWarrantyUntilOdometer(record.warrantyUntilOdometer?.toString() || '');
    setNotes(record.notes || '');
    setReminderTypeId(record.reminderTypeId);
    setReceiptPhotos(record.receiptPhotos ?? []);
  };

  const applyProviderDetails = (details: MaintenanceProviderDetails) => {
    if (details.name) setServiceProviderName(details.name);
    if (details.phone) setServiceProviderPhone(details.phone);
    if (details.address) setServiceProviderAddress(details.address);
  };

  const validate = (): ValidatedMaintenanceFields => {
    const odometerValue = validateOdometer(odometer);
    const dateValue = validateDate(date);
    const costValue = validateCost(cost);
    const warrantyDateValue = validateOptionalDate(warrantyUntilDate);
    const warrantyOdometerValue = validateOptionalOdometer(
      warrantyUntilOdometer,
      'warranty odometer',
    );

    if (!reminderTypeId) {
      throw new ValidationError('Please select a maintenance type');
    }

    return {
      reminderTypeId,
      date: dateValue,
      odometer: odometerValue,
      cost: costValue,
      warrantyUntilDate: warrantyDateValue,
      warrantyUntilOdometer: warrantyOdometerValue,
    };
  };

  const buildPayload = (
    validated: ValidatedMaintenanceFields,
    options: BuildPayloadOptions,
  ): MaintenanceRecordPayload => {
    const photos =
      options.receiptPhotos === 'always'
        ? { receiptPhotos }
        : receiptPhotos.length > 0
          ? { receiptPhotos }
          : {};

    return {
      reminderTypeId: validated.reminderTypeId,
      date: validated.date,
      odometer: validated.odometer,
      ...(validated.cost !== undefined && { cost: validated.cost, currency: options.currency }),
      serviceProviderName: serviceProviderName.trim() || undefined,
      serviceProviderPhone: serviceProviderPhone.trim() || undefined,
      serviceProviderAddress: serviceProviderAddress.trim() || undefined,
      warrantyUntilDate: validated.warrantyUntilDate,
      warrantyUntilOdometer: validated.warrantyUntilOdometer,
      ...photos,
      notes: notes.trim() || undefined,
    };
  };

  return {
    date,
    odometer,
    cost,
    serviceProviderName,
    serviceProviderPhone,
    serviceProviderAddress,
    warrantyUntilDate,
    warrantyUntilOdometer,
    notes,
    reminderTypeId,
    receiptPhotos,
    setDate,
    setOdometer,
    setCost,
    setServiceProviderName,
    setServiceProviderPhone,
    setServiceProviderAddress,
    setWarrantyUntilDate,
    setWarrantyUntilOdometer,
    setNotes,
    setReminderTypeId,
    setReceiptPhotos,
    capReason,
    setCapReason,
    loading,
    setLoading,
    error,
    setError,
    applyRecord,
    applyProviderDetails,
    validate,
    buildPayload,
  };
}
