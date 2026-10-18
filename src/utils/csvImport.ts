import type { ReminderType } from '../types';
import { parseCsvDate } from './csvDate';

export class CsvImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CsvImportError';
  }
}

export const CSV_SECTION_COLUMNS = {
  VEHICLES: ['Nickname', 'Model', 'Year', 'Current Odometer (km)', 'Created Date'],
  'MAINTENANCE HISTORY': [
    'Vehicle',
    'Date',
    'Odometer (km)',
    'Type',
    'Cost',
    'Currency',
    'Service Provider',
    'Provider Phone',
    'Provider Address',
    'Warranty Until Date',
    'Warranty Until Odometer',
    'Receipt Photos',
    'Notes',
  ],
  'VEHICLE DOCUMENTS': [
    'Vehicle',
    'Type',
    'Title',
    'Provider',
    'Policy / Ref #',
    'Issue Date',
    'Expiry Date',
    'Cost',
    'Currency',
    'Notes',
  ],
} as const;

type CsvSection = keyof typeof CSV_SECTION_COLUMNS;

export interface ParsedCsvImport {
  vehicles: Record<string, unknown>[];
  maintenanceRecords: Record<string, unknown>[];
  vehicleDocuments: Record<string, unknown>[];
}

export const parseCsvRows = (input: string): string[][] => {
  const text = input.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field !== '' || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
};

const isBlankRow = (row: string[]) => row.every((cell) => cell.trim() === '');

const isSectionName = (value: string): value is CsvSection =>
  Object.prototype.hasOwnProperty.call(CSV_SECTION_COLUMNS, value);

// Spreadsheet apps pad every row to the same width on re-save, so a title row may
// come back as `VEHICLES,,,,` rather than a single cell.
const sectionTitleOf = (row: string[]): string =>
  row.slice(1).every((cell) => cell.trim() === '') ? (row[0] ?? '').trim() : '';

const readSection = (
  rows: string[][],
  titleIndex: number,
  section: CsvSection,
): {
  headerIndex: Map<string, number>;
  dataRows: { lineNumber: number; cells: string[] }[];
  endIndex: number;
} => {
  const header = rows[titleIndex + 1];
  if (!header) {
    throw new CsvImportError(`${section} section has no column header row.`);
  }

  const headerIndex = new Map<string, number>();
  header.forEach((name, index) => {
    const key = name.trim();
    if (key && !headerIndex.has(key)) headerIndex.set(key, index);
  });

  const expected: readonly string[] = CSV_SECTION_COLUMNS[section];
  const missing = expected.filter((column) => !headerIndex.has(column));
  if (missing.length > 0) {
    throw new CsvImportError(`Missing column(s) in ${section}: ${missing.join(', ')}.`);
  }

  const dataRows: { lineNumber: number; cells: string[] }[] = [];
  let endIndex = titleIndex + 1;
  for (let i = titleIndex + 2; i < rows.length; i++) {
    if (isBlankRow(rows[i])) break;
    dataRows.push({ lineNumber: i + 1, cells: rows[i] });
    endIndex = i;
  }
  return { headerIndex, dataRows, endIndex };
};

export const parseExportCsv = (text: string, reminderTypes: ReminderType[]): ParsedCsvImport => {
  const rows = parseCsvRows(text);
  const result: ParsedCsvImport = { vehicles: [], maintenanceRecords: [], vehicleDocuments: [] };
  let sectionCount = 0;

  for (let i = 0; i < rows.length; i++) {
    const title = sectionTitleOf(rows[i]);
    if (!isSectionName(title)) continue;

    sectionCount++;
    const { headerIndex, dataRows, endIndex } = readSection(rows, i, title);
    // Resume scanning after this section so its data rows are never mistaken for titles.
    i = endIndex;
    const valueOf = (cells: string[], column: string) =>
      (cells[headerIndex.get(column) ?? -1] ?? '').trim();
    const optionalText = (value: string) => value || undefined;
    const parseOptionalNumber = (value: string, column: string, lineNumber: number) => {
      if (!value) return undefined;
      const parsed = Number(value);
      if (!Number.isFinite(parsed)) {
        throw new CsvImportError(
          `Invalid number "${value}" for ${column} in ${title} row ${lineNumber}.`,
        );
      }
      return parsed;
    };
    const parseDate = (value: string, column: string, lineNumber: number, required: boolean) => {
      if (!value) {
        if (required) {
          throw new CsvImportError(`Missing ${column} in ${title} row ${lineNumber}.`);
        }
        return undefined;
      }
      const parsed = parseCsvDate(value);
      if (!parsed.ok) {
        throw new CsvImportError(
          parsed.reason === 'ambiguous'
            ? `Ambiguous date "${value}" for ${column} in ${title} row ${lineNumber}: day and month could be swapped. Use YYYY-MM-DD.`
            : `Invalid date "${value}" in ${title} row ${lineNumber}.`,
        );
      }
      return parsed.date.toISOString();
    };

    for (const { lineNumber, cells } of dataRows) {
      if (title === 'VEHICLES') {
        const nickname = valueOf(cells, 'Nickname');
        if (!nickname) continue;
        result.vehicles.push({
          nickname,
          model: optionalText(valueOf(cells, 'Model')),
          year: parseOptionalNumber(valueOf(cells, 'Year'), 'Year', lineNumber),
          currentOdometer: parseOptionalNumber(
            valueOf(cells, 'Current Odometer (km)'),
            'Current Odometer (km)',
            lineNumber,
          ),
        });
      } else if (title === 'MAINTENANCE HISTORY') {
        const typeName = valueOf(cells, 'Type');
        if (!typeName) {
          throw new CsvImportError(`Missing Type in ${title} row ${lineNumber}.`);
        }
        const reminderType = reminderTypes.find(
          (type) => type.name.trim().toLowerCase() === typeName.toLowerCase(),
        );
        result.maintenanceRecords.push({
          vehicleName: valueOf(cells, 'Vehicle'),
          // Custom types are per-user, so an unknown name is kept for the importer to create.
          reminderTypeId: reminderType?.id,
          reminderTypeName: typeName,
          date: parseDate(valueOf(cells, 'Date'), 'Date', lineNumber, true),
          odometer: parseOptionalNumber(
            valueOf(cells, 'Odometer (km)'),
            'Odometer (km)',
            lineNumber,
          ),
          cost: parseOptionalNumber(valueOf(cells, 'Cost'), 'Cost', lineNumber),
          currency: optionalText(valueOf(cells, 'Currency')),
          serviceProviderName: optionalText(valueOf(cells, 'Service Provider')),
          serviceProviderPhone: optionalText(valueOf(cells, 'Provider Phone')),
          serviceProviderAddress: optionalText(valueOf(cells, 'Provider Address')),
          warrantyUntilDate: parseDate(
            valueOf(cells, 'Warranty Until Date'),
            'Warranty Until Date',
            lineNumber,
            false,
          ),
          warrantyUntilOdometer: parseOptionalNumber(
            valueOf(cells, 'Warranty Until Odometer'),
            'Warranty Until Odometer',
            lineNumber,
          ),
          notes: optionalText(valueOf(cells, 'Notes')),
        });
      } else {
        result.vehicleDocuments.push({
          vehicleName: valueOf(cells, 'Vehicle'),
          type: optionalText(valueOf(cells, 'Type')),
          title: optionalText(valueOf(cells, 'Title')),
          provider: optionalText(valueOf(cells, 'Provider')),
          policyNumber: optionalText(valueOf(cells, 'Policy / Ref #')),
          issueDate: parseDate(valueOf(cells, 'Issue Date'), 'Issue Date', lineNumber, false),
          expiryDate: parseDate(valueOf(cells, 'Expiry Date'), 'Expiry Date', lineNumber, true),
          cost: parseOptionalNumber(valueOf(cells, 'Cost'), 'Cost', lineNumber),
          currency: optionalText(valueOf(cells, 'Currency')),
          notes: optionalText(valueOf(cells, 'Notes')),
        });
      }
    }
  }

  if (sectionCount === 0) {
    throw new CsvImportError(
      'No VEHICLES, MAINTENANCE HISTORY or VEHICLE DOCUMENTS section found in the CSV file.',
    );
  }
  return result;
};
