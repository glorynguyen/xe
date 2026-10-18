import { describe, expect, it } from 'vitest';
import type { ReminderType } from '../types';
import { parseCsvRows, parseExportCsv } from './csvImport';

describe('parseCsvRows', () => {
  it('parses plain comma-separated rows', () => {
    expect(parseCsvRows('a,b,c\n1,2,3')).toEqual([
      ['a', 'b', 'c'],
      ['1', '2', '3'],
    ]);
  });

  it('keeps commas inside quoted fields', () => {
    expect(parseCsvRows('"Honda, Civic",2020')).toEqual([['Honda, Civic', '2020']]);
  });

  it('unescapes doubled quotes inside quoted fields', () => {
    expect(parseCsvRows('"say ""hi"""')).toEqual([['say "hi"']]);
  });

  it('keeps newlines inside quoted fields', () => {
    expect(parseCsvRows('"line1\nline2",x')).toEqual([['line1\nline2', 'x']]);
  });

  it('handles CRLF line endings', () => {
    expect(parseCsvRows('a,b\r\n1,2\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('strips a leading UTF-8 BOM', () => {
    expect(parseCsvRows('\uFEFFNickname,Model')).toEqual([['Nickname', 'Model']]);
  });

  it('keeps empty fields and blank rows', () => {
    expect(parseCsvRows('a,,c\n\nd')).toEqual([['a', '', 'c'], [''], ['d']]);
  });
});

describe('parseExportCsv', () => {
  const reminderTypes: ReminderType[] = [{ id: 'type1', name: 'Oil Change', isCustom: false }];

  it('recognises section titles padded with empty cells by a spreadsheet re-save', () => {
    const csv = [
      'Maintenance Tracker - Data Export,,,,,,,,,,,,',
      ',,,,,,,,,,,,',
      'VEHICLES,,,,,,,,,,,,',
      'Nickname,Model,Year,Current Odometer (km),Created Date,,,,,,,,',
      'Civic,Honda,2020,22000,"Jan 2, 2023",,,,,,,,',
      ',,,,,,,,,,,,',
      'MAINTENANCE HISTORY,,,,,,,,,,,,',
      'Vehicle,Date,Odometer (km),Type,Cost,Currency,Service Provider,Provider Phone,Provider Address,Warranty Until Date,Warranty Until Odometer,Receipt Photos,Notes',
      'Civic,"Jul 12, 2023",18000,Oil Change,88,USD,,,,,,0,',
      ',,,,,,,,,,,,',
      '  VEHICLE DOCUMENTS  ,,,,,,,,,,,,',
      'Vehicle,Type,Title,Provider,Policy / Ref #,Issue Date,Expiry Date,Cost,Currency,Notes,,,',
      'Civic,insurance,Policy,Acme,P-1,,"Jan 1, 2025",,,,,,',
    ].join('\r\n');

    const result = parseExportCsv(csv, reminderTypes);

    expect(result.vehicles).toEqual([
      expect.objectContaining({ nickname: 'Civic', model: 'Honda', year: 2020 }),
    ]);
    expect(result.maintenanceRecords).toEqual([
      expect.objectContaining({ vehicleName: 'Civic', reminderTypeId: 'type1', odometer: 18000 }),
    ]);
    expect(result.vehicleDocuments).toEqual([
      expect.objectContaining({ vehicleName: 'Civic', title: 'Policy', policyNumber: 'P-1' }),
    ]);
  });

  it('imports calendar dates as UTC midnight for both ISO and legacy month-name cells', () => {
    const csv = [
      'MAINTENANCE HISTORY',
      'Vehicle,Date,Odometer (km),Type,Cost,Currency,Service Provider,Provider Phone,Provider Address,Warranty Until Date,Warranty Until Odometer,Receipt Photos,Notes',
      'Civic,2023-07-12,18000,Oil Change,,,,,,"Jul 12, 2024",,0,',
      '',
      'VEHICLE DOCUMENTS',
      'Vehicle,Type,Title,Provider,Policy / Ref #,Issue Date,Expiry Date,Cost,Currency,Notes',
      'Civic,insurance,Policy,,,13/01/2024,2025-01-10,,,',
    ].join('\n');

    const result = parseExportCsv(csv, reminderTypes);

    expect(result.maintenanceRecords[0]).toMatchObject({
      date: '2023-07-12T00:00:00.000Z',
      warrantyUntilDate: '2024-07-12T00:00:00.000Z',
    });
    expect(result.vehicleDocuments[0]).toMatchObject({
      issueDate: '2024-01-13T00:00:00.000Z',
      expiryDate: '2025-01-10T00:00:00.000Z',
    });
  });

  it('does not treat a data row that looks like a section title as a new section', () => {
    const csv = [
      'VEHICLES,,,,',
      'Nickname,Model,Year,Current Odometer (km),Created Date',
      'MAINTENANCE HISTORY,,,,',
      'Pickup,Ford,2019,15000,',
    ].join('\n');

    const result = parseExportCsv(csv, reminderTypes);

    expect(result.vehicles.map((vehicle) => vehicle.nickname)).toEqual([
      'MAINTENANCE HISTORY',
      'Pickup',
    ]);
    expect(result.maintenanceRecords).toEqual([]);
  });

  it('keeps the name of a service type that does not exist yet instead of rejecting it', () => {
    const csv = [
      'MAINTENANCE HISTORY',
      'Vehicle,Date,Odometer (km),Type,Cost,Currency,Service Provider,Provider Phone,Provider Address,Warranty Until Date,Warranty Until Odometer,Receipt Photos,Notes',
      'Civic,2023-07-12,18000, Car Wash ,,,,,,,,0,',
      'Civic,2023-08-12,19000,oil change,,,,,,,,0,',
    ].join('\n');

    const result = parseExportCsv(csv, reminderTypes);

    expect(result.maintenanceRecords[0]).toMatchObject({
      reminderTypeId: undefined,
      reminderTypeName: 'Car Wash',
    });
    expect(result.maintenanceRecords[1]).toMatchObject({
      reminderTypeId: 'type1',
      reminderTypeName: 'oil change',
    });
  });

  it('still rejects a row whose first cell is a section name but has other content', () => {
    expect(() => parseExportCsv('VEHICLES,extra\nNickname,Model', reminderTypes)).toThrow(
      'No VEHICLES, MAINTENANCE HISTORY or VEHICLE DOCUMENTS section found',
    );
  });
});
