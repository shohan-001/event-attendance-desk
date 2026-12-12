import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { getDataClient } from '../lib/amplify';
import {
  autoDetectColumns,
  buildExportTable,
  downloadCsvExport,
  downloadXlsxExport,
  fetchGoogleSheetAsCsv,
  parseCsvText,
  parseXlsxFile,
  prepareImportRows,
  resolveDuplicates,
  type ColumnMapping,
  type DuplicateResolution,
  type ParsedSheet,
  type ParsedWorkbook,
} from '../lib/spreadsheet';
import type {
  AttendeeContactRecord,
  AttendeeRecord,
  EventRecord,
} from '../types/models';

interface AdminScreenProps {
  event: EventRecord;
  attendees: AttendeeRecord[];
  onEventUpdated: (event: EventRecord) => void;
  onEventDeleted: () => void;
  onRefetch: () => Promise<void>;
}

const MAPPING_FIELDS: { key: keyof ColumnMapping; label: string; required?: boolean }[] = [
  { key: 'fullName', label: 'Full Name', required: true },
  { key: 'studentNumber', label: 'Student Number' },
  { key: 'email', label: 'Email (admin only)' },
  { key: 'phone', label: 'Phone (admin only)' },
  { key: 'gender', label: 'Gender' },
  { key: 'rsvp', label: 'RSVP' },
  { key: 'foodPreference', label: 'Food Preference' },
  { key: 'attendance', label: 'Attendance' },
];

export function AdminScreen({
  event,
  attendees,
  onEventUpdated,
  onEventDeleted,
  onRefetch,
}: AdminScreenProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Import state
  const [sheetsUrl, setSheetsUrl] = useState('');
  const [fetchingSheet, setFetchingSheet] = useState(false);
  const [workbook, setWorkbook] = useState<ParsedWorkbook | null>(null);
  const [selectedTab, setSelectedTab] = useState('');
  const [parsedSheet, setParsedSheet] = useState<ParsedSheet | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const [resolutions, setResolutions] = useState<Record<string, DuplicateResolution>>({});
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<string | null>(null);

  // Export & delete state
  const [exporting, setExporting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteMode, setConfirmDeleteMode] = useState<
    null | 'attendees' | 'event'
  >(null);

  // Status banner
  const [status, setStatus] = useState<{
    type: 'ok' | 'warn' | 'error';
    text: string;
  } | null>(null);

  function loadParsedSheet(sheet: ParsedSheet) {
    setParsedSheet(sheet);
    setMapping(autoDetectColumns(sheet));
    setResolutions({});
    setStatus(null);
  }

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setStatus(null);
    setWorkbook(null);
    setParsedSheet(null);
    setMapping(null);

    try {
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.csv') || lower.endsWith('.txt')) {
        const text = await file.text();
        const sheet = parseCsvText(text);
        if (sheet.headers.length === 0) {
          setStatus({ type: 'error', text: 'CSV file is empty.' });
          return;
        }
        loadParsedSheet(sheet);
      } else if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
        const wb = await parseXlsxFile(file);
        if (wb.sheetNames.length === 0) {
          setStatus({ type: 'error', text: 'Workbook has no tabs.' });
          return;
        }
        if (wb.sheetNames.length === 1) {
          const sheet = wb.getSheet(wb.sheetNames[0]);
          loadParsedSheet(sheet);
        } else {
          setWorkbook(wb);
          setSelectedTab(wb.sheetNames[0]);
        }
      } else {
        setStatus({
          type: 'error',
          text: 'Unsupported file type. Upload a .csv or .xlsx file.',
        });
      }
    } catch (err) {
      setStatus({
        type: 'error',
        text: err instanceof Error ? err.message : 'Failed to read file.',
      });
    }
  }

  function handleSelectWorkbookTab() {
    if (!workbook || !selectedTab) return;
    const sheet = workbook.getSheet(selectedTab);
    if (sheet.headers.length === 0) {
      setStatus({ type: 'error', text: `Tab "${selectedTab}" is empty.` });
      return;
    }
    loadParsedSheet(sheet);
  }

  async function handleFetchGoogleSheet(e: FormEvent) {
    e.preventDefault();
    if (!sheetsUrl.trim()) return;
    setFetchingSheet(true);
    setStatus(null);
    setWorkbook(null);
    setParsedSheet(null);
    setMapping(null);

    try {
      const sheet = await fetchGoogleSheetAsCsv(sheetsUrl);
      loadParsedSheet(sheet);
    } catch (err) {
      setStatus({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Could not fetch Google Sheet. Upload a CSV or XLSX file instead.',
      });
      fileInputRef.current?.focus();
    } finally {
      setFetchingSheet(false);
    }
  }

  const prepared = useMemo(() => {
    if (!parsedSheet || !mapping || !mapping.fullName) return null;
    return prepareImportRows(parsedSheet, mapping);
  }, [parsedSheet, mapping]);

  async function handleRunImport() {
    if (!parsedSheet || !mapping || !prepared) return;
    setImporting(true);
    setStatus(null);

    try {
      const client = getDataClient();
      const rowsToImport = resolveDuplicates(prepared, resolutions);

      const existingById = new Map(
        attendees.map((a) => [a.studentNumber, a])
      );

      // Load existing contacts to decide create vs update
      const existingContactIds = new Set<string>();
      let contactToken: string | null | undefined = undefined;
      do {
        const res = (await client.models.AttendeeContact.list({
          eventId: event.id,
          limit: 500,
          nextToken: contactToken ?? undefined,
          authMode: 'userPool',
        })) as {
          data?: AttendeeContactRecord[];
          nextToken?: string | null;
          errors?: { message: string }[];
        };
        for (const c of res.data ?? []) {
          if (c) existingContactIds.add(c.studentNumber);
        }
        contactToken = res.nextToken;
      } while (contactToken);

      let createdCount = 0;
      let updatedCount = 0;
      let preservedCheckIns = 0;

      for (let i = 0; i < rowsToImport.length; i += 1) {
        const row = rowsToImport[i];
        setImportProgress(`Importing ${i + 1} of ${rowsToImport.length}...`);

        const existing = existingById.get(row.studentNumber);
        if (existing) {
          const keepPresent = existing.present || row.importedPresent;
          if (existing.present) preservedCheckIns += 1;

          const updateRes = await client.models.Attendee.update(
            {
              eventId: event.id,
              studentNumber: row.studentNumber,
              name: row.name,
              gender: row.gender,
              rsvp: row.rsvp,
              rsvpOriginal: row.rsvpOriginal,
              foodPreference: row.foodPreference,
              present: keepPresent,
              checkedInAt: existing.present
                ? existing.checkedInAt ?? undefined
                : row.importedPresent
                  ? new Date().toISOString()
                  : undefined,
              checkedInBy: existing.present
                ? existing.checkedInBy ?? undefined
                : row.importedPresent
                  ? 'Imported'
                  : undefined,
              walkIn: existing.walkIn,
            },
            { authMode: 'userPool' }
          );
          if (updateRes.errors && updateRes.errors.length > 0) {
            throw new Error(updateRes.errors[0].message);
          }
          updatedCount += 1;
        } else {
          const createRes = await client.models.Attendee.create(
            {
              eventId: event.id,
              studentNumber: row.studentNumber,
              name: row.name,
              gender: row.gender,
              rsvp: row.rsvp,
              rsvpOriginal: row.rsvpOriginal,
              foodPreference: row.foodPreference,
              present: row.importedPresent,
              checkedInAt: row.importedPresent
                ? new Date().toISOString()
                : undefined,
              checkedInBy: row.importedPresent ? 'Imported' : undefined,
              walkIn: false,
            },
            { authMode: 'userPool' }
          );
          if (createRes.errors && createRes.errors.length > 0) {
            throw new Error(createRes.errors[0].message);
          }
          createdCount += 1;
        }

        // Admin-only contact & raw originalRow
        const contactPayload = {
          eventId: event.id,
          studentNumber: row.studentNumber,
          email: row.email,
          phone: row.phone,
          originalRow: JSON.stringify(row.originalRow),
        };

        if (existingContactIds.has(row.studentNumber)) {
          await client.models.AttendeeContact.update(contactPayload, {
            authMode: 'userPool',
          });
        } else {
          await client.models.AttendeeContact.create(contactPayload, {
            authMode: 'userPool',
          });
          existingContactIds.add(row.studentNumber);
        }
      }

      // Persist original column headers on Event for lossless export
      const evRes = await client.models.Event.update(
        {
          id: event.id,
          originalHeaders: parsedSheet.headers,
        },
        { authMode: 'userPool' }
      );
      if (evRes.data) {
        onEventUpdated({
          ...event,
          originalHeaders: evRes.data.originalHeaders,
        });
      }

      await onRefetch();
      setParsedSheet(null);
      setMapping(null);
      setWorkbook(null);
      setSheetsUrl('');
      if (fileInputRef.current) fileInputRef.current.value = '';

      setStatus({
        type: 'ok',
        text: `Import complete: ${createdCount} added, ${updatedCount} updated${
          preservedCheckIns > 0
            ? ` (${preservedCheckIns} existing check-ins preserved)`
            : ''
        }.`,
      });
    } catch (err) {
      setStatus({
        type: 'error',
        text: err instanceof Error ? err.message : 'Import failed.',
      });
    } finally {
      setImporting(false);
      setImportProgress(null);
    }
  }

  async function handleExport(format: 'csv' | 'xlsx') {
    setExporting(true);
    setStatus(null);
    try {
      const client = getDataClient();
      const contactMap = new Map<string, AttendeeContactRecord>();
      let nextToken: string | null | undefined = undefined;

      do {
        const res = (await client.models.AttendeeContact.list({
          eventId: event.id,
          limit: 500,
          nextToken: nextToken ?? undefined,
          authMode: 'userPool',
        })) as {
          data?: AttendeeContactRecord[];
          nextToken?: string | null;
          errors?: { message: string }[];
        };
        if (res.errors && res.errors.length > 0) {
          throw new Error(res.errors[0].message);
        }
        for (const c of res.data ?? []) {
          if (c) {
            contactMap.set(c.studentNumber, {
              eventId: c.eventId,
              studentNumber: c.studentNumber,
              email: c.email,
              phone: c.phone,
              originalRow: c.originalRow as Record<string, string> | string | null,
            });
          }
        }
        nextToken = res.nextToken;
      } while (nextToken);

      const originalHeaders = (event.originalHeaders ?? []).filter(
        (h): h is string => Boolean(h)
      );
      const { headers, rows } = buildExportTable(
        attendees,
        contactMap,
        originalHeaders
      );

      const safeName = event.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');
      const filename = `${safeName || 'event'}-${event.date}-attendance`;

      if (format === 'csv') {
        downloadCsvExport(filename, headers, rows);
      } else {
        downloadXlsxExport(filename, headers, rows);
      }

      setStatus({
        type: 'ok',
        text: `Exported ${rows.length} rows as ${format.toUpperCase()}.`,
      });
    } catch (err) {
      setStatus({
        type: 'error',
        text: err instanceof Error ? err.message : 'Export failed.',
      });
    } finally {
      setExporting(false);
    }
  }

  async function handleDelete(mode: 'attendees' | 'event') {
    setDeleting(true);
    setStatus(null);
    try {
      const client = getDataClient();

      // Delete all Attendee records
      for (const att of attendees) {
        await client.models.Attendee.delete(
          { eventId: event.id, studentNumber: att.studentNumber },
          { authMode: 'userPool' }
        );
      }

      // Delete all AttendeeContact records
      let nextToken: string | null | undefined = undefined;
      do {
        const res = (await client.models.AttendeeContact.list({
          eventId: event.id,
          limit: 500,
          nextToken: nextToken ?? undefined,
          authMode: 'userPool',
        })) as {
          data?: AttendeeContactRecord[];
          nextToken?: string | null;
          errors?: { message: string }[];
        };
        for (const c of res.data ?? []) {
          if (c) {
            await client.models.AttendeeContact.delete(
              { eventId: c.eventId, studentNumber: c.studentNumber },
              { authMode: 'userPool' }
            );
          }
        }
        nextToken = res.nextToken;
      } while (nextToken);

      if (mode === 'event') {
        await client.models.Event.delete(
          { id: event.id },
          { authMode: 'userPool' }
        );
        onEventDeleted();
        return;
      }

      await onRefetch();
      setConfirmDeleteMode(null);
      setStatus({ type: 'ok', text: 'All attendee data deleted for this event.' });
    } catch (err) {
      setStatus({
        type: 'error',
        text: err instanceof Error ? err.message : 'Delete failed.',
      });
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="stack">
      {status && (
        <div
          className={`banner ${
            status.type === 'ok'
              ? 'banner-ok'
              : status.type === 'warn'
                ? 'banner-warn'
                : 'banner-error'
          }`}
          role="status"
        >
          {status.text}
        </div>
      )}

      <section className="section">
        <h2>Import attendees</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Re-importing updates details while keeping existing check-ins.
        </p>

        <div className="field">
          <label htmlFor="sheet-upload">Upload .csv or .xlsx file</label>
          <input
            ref={fileInputRef}
            id="sheet-upload"
            type="file"
            accept=".csv,.xlsx,.xls"
            onChange={(e) => void handleFileChange(e)}
            disabled={importing}
          />
        </div>

        <form onSubmit={handleFetchGoogleSheet} className="stack">
          <div className="banner banner-warn" style={{ marginBottom: 0 }}>
            Google Sheets link import only works if the sheet is shared as
            &ldquo;Anyone with the link&rdquo;, which exposes student personal
            data publicly. Prefer downloading as CSV/XLSX and uploading above.
          </div>

          <div className="field" style={{ marginBottom: 0 }}>
            <label htmlFor="sheets-link">Or paste Google Sheets link</label>
            <input
              id="sheets-link"
              type="url"
              value={sheetsUrl}
              onChange={(e) => setSheetsUrl(e.target.value)}
              placeholder="https://docs.google.com/spreadsheets/d/..."
              disabled={fetchingSheet || importing}
            />
          </div>

          <div>
            <button
              type="submit"
              disabled={fetchingSheet || importing || !sheetsUrl.trim()}
            >
              {fetchingSheet ? 'Fetching...' : 'Load Google Sheet'}
            </button>
          </div>
        </form>

        {workbook && !parsedSheet && (
          <div className="stack" style={{ marginTop: '16px' }}>
            <h3>Choose workbook tab</h3>
            <div className="field" style={{ marginBottom: 0 }}>
              <label htmlFor="workbook-tab">Sheet tab</label>
              <select
                id="workbook-tab"
                value={selectedTab}
                onChange={(e) => setSelectedTab(e.target.value)}
              >
                {workbook.sheetNames.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <button
                type="button"
                className="btn-primary"
                onClick={handleSelectWorkbookTab}
              >
                Use this tab
              </button>
            </div>
          </div>
        )}

        {parsedSheet && mapping && (
          <div className="stack" style={{ marginTop: '20px' }}>
            <h3>Confirm column mapping</h3>
            <div className="table-scroll">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Field</th>
                    <th>Spreadsheet column</th>
                  </tr>
                </thead>
                <tbody>
                  {MAPPING_FIELDS.map((field) => (
                    <tr key={field.key}>
                      <td>
                        <strong>{field.label}</strong>
                        {field.required ? ' *' : ''}
                      </td>
                      <td>
                        <select
                          aria-label={field.label}
                          value={mapping[field.key]}
                          onChange={(e) =>
                            setMapping((prev) =>
                              prev
                                ? { ...prev, [field.key]: e.target.value }
                                : prev
                            )
                          }
                        >
                          <option value="">(Not mapped)</option>
                          {parsedSheet.headers.map((h) => (
                            <option key={h} value={h}>
                              {h}
                            </option>
                          ))}
                        </select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {!mapping.fullName ? (
              <div className="banner banner-error">
                Select a Full Name column to continue.
              </div>
            ) : (
              prepared && (
                <div className="stack">
                  <div className="banner" style={{ marginBottom: 0 }}>
                    <strong>Import preview:</strong>{' '}
                    {prepared.validRows.length} unique rows,{' '}
                    {prepared.duplicates.length} duplicate group(s) to resolve.
                    {prepared.skippedTotalRows > 0 &&
                      ` Ignored ${prepared.skippedTotalRows} total/summary row(s).`}
                    {prepared.skippedBlankRows > 0 &&
                      ` Ignored ${prepared.skippedBlankRows} blank-name row(s).`}
                  </div>

                  {prepared.duplicates.length > 0 && (
                    <div className="stack">
                      <h3>Resolve possible duplicates</h3>
                      {prepared.duplicates.map((group) => (
                        <div key={group.key} className="section" style={{ marginBottom: 0 }}>
                          <p style={{ marginTop: 0 }}>
                            <strong>
                              Duplicate{' '}
                              {group.reason === 'studentNumber'
                                ? 'student number'
                                : 'name'}
                              :
                            </strong>{' '}
                            {group.rows[0].name} ({group.rows[0].studentNumber})
                          </p>
                          <ul className="muted" style={{ paddingLeft: '20px' }}>
                            {group.rows.map((r) => (
                              <li key={r.rowIndex}>
                                Row {r.rowIndex}: {r.name} | ID: {r.studentNumber} |
                                RSVP: {r.rsvp} | Food: {r.foodPreference || '-'}
                              </li>
                            ))}
                          </ul>
                          <div className="field" style={{ marginBottom: 0 }}>
                            <label htmlFor={`dup-${group.key}`}>Resolution</label>
                            <select
                              id={`dup-${group.key}`}
                              value={resolutions[group.key] ?? 'keep_first'}
                              onChange={(e) =>
                                setResolutions((prev) => ({
                                  ...prev,
                                  [group.key]: e.target
                                    .value as DuplicateResolution,
                                }))
                              }
                            >
                              <option value="keep_first">Keep first row</option>
                              <option value="keep_last">Keep last row</option>
                              <option value="merge">Merge non-empty fields</option>
                              <option value="keep_all">
                                Keep all (assign separate IDs)
                              </option>
                            </select>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <div className="row">
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={importing}
                      onClick={() => void handleRunImport()}
                    >
                      {importing
                        ? importProgress || 'Importing...'
                        : 'Confirm and import'}
                    </button>
                    <button
                      type="button"
                      disabled={importing}
                      onClick={() => {
                        setParsedSheet(null);
                        setMapping(null);
                        setWorkbook(null);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )
            )}
          </div>
        )}
      </section>

      <section className="section">
        <h2>Export attendance</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Includes original columns plus Attendance, Check-in Time, Checked In
          By, and Walk-in. Cells starting with =, +, -, or @ are neutralised.
        </p>
        <div className="row">
          <button
            type="button"
            disabled={exporting || attendees.length === 0}
            onClick={() => void handleExport('csv')}
          >
            {exporting ? 'Exporting...' : 'Export CSV'}
          </button>
          <button
            type="button"
            disabled={exporting || attendees.length === 0}
            onClick={() => void handleExport('xlsx')}
          >
            {exporting ? 'Exporting...' : 'Export XLSX'}
          </button>
        </div>
      </section>

      <section className="section">
        <h2>Delete data</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Permanent action. Export a backup before deleting event data.
        </p>

        {!confirmDeleteMode ? (
          <div className="row">
            <button
              type="button"
              className="btn-danger"
              disabled={deleting || attendees.length === 0}
              onClick={() => setConfirmDeleteMode('attendees')}
            >
              Delete all attendees
            </button>
            <button
              type="button"
              className="btn-danger"
              disabled={deleting}
              onClick={() => setConfirmDeleteMode('event')}
            >
              Delete event and all data
            </button>
          </div>
        ) : (
          <div className="banner banner-error" style={{ marginBottom: 0 }}>
            <p style={{ marginTop: 0 }}>
              {confirmDeleteMode === 'event'
                ? `Delete "${event.name}" and all ${attendees.length} attendee records?`
                : `Delete all ${attendees.length} attendee and contact records for "${event.name}"?`}
            </p>
            <div className="row">
              <button
                type="button"
                className="btn-danger"
                disabled={deleting}
                onClick={() => void handleDelete(confirmDeleteMode)}
              >
                {deleting ? 'Deleting...' : 'Confirm delete'}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => setConfirmDeleteMode(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
