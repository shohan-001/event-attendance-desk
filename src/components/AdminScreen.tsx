import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from 'react';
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
import { ConfirmDialog } from './ConfirmDialog';
import { AdminAttendeesPanel } from './AdminAttendeesPanel';
import { AdminCheckpointsPanel } from './AdminCheckpointsPanel';
import type {
  AttendeeContactRecord,
  AttendeeRecord,
  CheckpointMarkRecord,
  EventRecord,
  UserProfile,
} from '../types/models';

import type { InviteCredential } from './InviteDialog';

interface AdminScreenProps {
  event: EventRecord;
  profile: UserProfile;
  attendees: AttendeeRecord[];
  onEventUpdated: (event: EventRecord) => void;
  onEventDeleted: () => void;
  onRefetch: () => Promise<void>;
  onOpenInvite: (credential?: InviteCredential) => void;
}

type AdminSection =
  | 'import'
  | 'attendees'
  | 'checkpoints'
  | 'export'
  | 'volunteers'
  | 'danger';
type ImportStep = 1 | 2 | 3 | 4;

interface VolunteerAccount {
  username: string;
  email: string;
  name?: string | null;
  role: string;
  status: string;
  enabled: boolean;
  createdAt?: string | null;
}

const IMPORT_STEPS: { step: ImportStep; label: string }[] = [
  { step: 1, label: 'Upload' },
  { step: 2, label: 'Match' },
  { step: 3, label: 'Review' },
  { step: 4, label: 'Confirm' },
];

const MAPPING_FIELDS: {
  key: keyof ColumnMapping;
  label: string;
  required?: boolean;
}[] = [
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
  profile,
  attendees,
  onEventUpdated,
  onEventDeleted,
  onRefetch,
  onOpenInvite,
}: AdminScreenProps) {
  const [section, setSection] = useState<AdminSection>('import');
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Import stepper state
  const [importStep, setImportStep] = useState<ImportStep>(1);
  const [sheetsUrl, setSheetsUrl] = useState('');
  const [fetchingSheet, setFetchingSheet] = useState(false);
  const [workbook, setWorkbook] = useState<ParsedWorkbook | null>(null);
  const [selectedTab, setSelectedTab] = useState('');
  const [parsedSheet, setParsedSheet] = useState<ParsedSheet | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const [resolutions, setResolutions] = useState<
    Record<string, DuplicateResolution>
  >({});
  const [importing, setImporting] = useState(false);
  const [importProgress, setImportProgress] = useState<string | null>(null);

  // Export, Archive & Danger state
  const [exporting, setExporting] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDeleteMode, setConfirmDeleteMode] = useState<
    null | 'attendees' | 'event'
  >(null);

  // Volunteers management state
  const [volunteers, setVolunteers] = useState<VolunteerAccount[]>([]);
  const [loadingVolunteers, setLoadingVolunteers] = useState(false);
  const [newVolEmail, setNewVolEmail] = useState('');
  const [newVolName, setNewVolName] = useState('');
  const [newVolRole, setNewVolRole] = useState<'Volunteer' | 'Admin'>('Volunteer');
  const [creatingVol, setCreatingVol] = useState(false);
  const [busyVolKey, setBusyVolKey] = useState<string | null>(null);
  const [issuedCredential, setIssuedCredential] = useState<{
    email: string;
    password: string;
    title: string;
  } | null>(null);
  const [confirmDisableVol, setConfirmDisableVol] =
    useState<VolunteerAccount | null>(null);

  // Status banner
  const [status, setStatus] = useState<{
    type: 'ok' | 'warn' | 'error';
    text: string;
  } | null>(null);

  const loadVolunteers = useCallback(async () => {
    setLoadingVolunteers(true);
    try {
      const client = getDataClient();
      const res = await client.queries.listVolunteers({ authMode: 'userPool' });
      if (res.errors && res.errors.length > 0) {
        throw new Error(res.errors[0].message);
      }
      const list = (res.data ?? []).filter(
        (v): v is VolunteerAccount => Boolean(v)
      );
      setVolunteers(list);
    } catch (err) {
      setStatus({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Could not load volunteer accounts.',
      });
    } finally {
      setLoadingVolunteers(false);
    }
  }, []);

  useEffect(() => {
    if (section === 'volunteers') {
      void loadVolunteers();
    }
  }, [section, loadVolunteers]);

  function resetImportFlow() {
    setImportStep(1);
    setWorkbook(null);
    setSelectedTab('');
    setParsedSheet(null);
    setMapping(null);
    setResolutions({});
    setSheetsUrl('');
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  function loadParsedSheet(sheet: ParsedSheet) {
    setParsedSheet(sheet);
    setMapping(autoDetectColumns(sheet));
    setResolutions({});
    setImportStep(2);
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
          loadParsedSheet(wb.getSheet(wb.sheetNames[0]));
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

  const resolvedPreviewRows = useMemo(() => {
    if (!prepared) return [];
    return resolveDuplicates(prepared, resolutions);
  }, [prepared, resolutions]);

  const generatedIdCount = useMemo(
    () => resolvedPreviewRows.filter((r) => r.generatedId).length,
    [resolvedPreviewRows]
  );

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
        };
        for (const c of res.data ?? []) {
          if (c) existingContactIds.add(c.studentNumber);
        }
        contactToken = res.nextToken;
      } while (contactToken);

      // Enforce organization attendee-per-event quota for non-SuperAdmin orgs
      const tenantOrgId = event.orgId ?? profile.orgId ?? undefined;
      const tenantAdminGroup = event.adminGroup ?? profile.adminGroup ?? undefined;
      const tenantVolGroup =
        event.volunteerGroup ?? profile.volunteerGroup ?? undefined;

      if (!profile.isSuperAdmin && tenantOrgId) {
        const orgRes = await client.models.Organization.get(
          { id: tenantOrgId },
          { authMode: 'userPool' }
        );
        const org = orgRes.data;
        if (org?.status === 'suspended') {
          throw new Error(
            'Your organization is currently suspended. Contact the site administrator.'
          );
        }
        const maxPerEvent = org?.maxAttendeesPerEvent ?? 500;
        if (rowsToImport.length > maxPerEvent) {
          throw new Error(
            `Free-tier limit is ${maxPerEvent} attendees per event (this sheet has ${rowsToImport.length}).`
          );
        }
      }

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
              orgId: tenantOrgId,
              adminGroup: tenantAdminGroup,
              volunteerGroup: tenantVolGroup,
              name: row.name,
              gender: row.gender,
              rsvp: row.rsvp,
              rsvpOriginal: row.rsvpOriginal,
              foodPreference: row.foodPreference,
              present: row.importedPresent,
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

        const contactPayload = {
          eventId: event.id,
          studentNumber: row.studentNumber,
          orgId: tenantOrgId,
          adminGroup: tenantAdminGroup,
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
      resetImportFlow();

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
              originalRow: c.originalRow as
                | Record<string, string>
                | string
                | null,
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

  async function handleCreateVolunteer(e: FormEvent) {
    e.preventDefault();
    if (!newVolEmail.trim()) return;
    setCreatingVol(true);
    setStatus(null);
    setIssuedCredential(null);

    try {
      const client = getDataClient();
      const res = await client.mutations.createVolunteer(
        {
          email: newVolEmail.trim(),
          name: newVolName.trim() || undefined,
          role: newVolRole,
        },
        { authMode: 'userPool' }
      );
      if (res.errors && res.errors.length > 0) {
        throw new Error(res.errors[0].message);
      }
      if (res.data) {
        setIssuedCredential({
          email: res.data.account.email,
          password: res.data.temporaryPassword,
          title: `Account created for ${res.data.account.email}`,
        });
        setNewVolEmail('');
        setNewVolName('');
        setNewVolRole('Volunteer');
        await loadVolunteers();
      }
    } catch (err) {
      setStatus({
        type: 'error',
        text:
          err instanceof Error ? err.message : 'Could not create volunteer.',
      });
    } finally {
      setCreatingVol(false);
    }
  }

  async function handleToggleVolunteerEnabled(
    account: VolunteerAccount,
    enabled: boolean
  ) {
    setBusyVolKey(account.username);
    setStatus(null);
    try {
      const client = getDataClient();
      const res = await client.mutations.setVolunteerEnabled(
        { username: account.username, enabled },
        { authMode: 'userPool' }
      );
      if (res.errors && res.errors.length > 0) {
        throw new Error(res.errors[0].message);
      }
      setStatus({
        type: 'ok',
        text: `${account.email} is now ${enabled ? 'enabled' : 'disabled'}.`,
      });
      await loadVolunteers();
    } catch (err) {
      setStatus({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Could not update account status.',
      });
    } finally {
      setConfirmDisableVol(null);
      setBusyVolKey(null);
    }
  }

  async function handleResetVolunteerPassword(account: VolunteerAccount) {
    setBusyVolKey(account.username);
    setStatus(null);
    setIssuedCredential(null);
    try {
      const client = getDataClient();
      const res = await client.mutations.resetVolunteerPassword(
        { username: account.username },
        { authMode: 'userPool' }
      );
      if (res.errors && res.errors.length > 0) {
        throw new Error(res.errors[0].message);
      }
      if (res.data?.mode === 'TEMPORARY_PASSWORD' && res.data.temporaryPassword) {
        setIssuedCredential({
          email: account.email,
          password: res.data.temporaryPassword,
          title: `New temporary password for ${account.email}`,
        });
      } else {
        setStatus({
          type: 'ok',
          text: `Password reset code sent to ${account.email}.`,
        });
      }
    } catch (err) {
      setStatus({
        type: 'error',
        text:
          err instanceof Error ? err.message : 'Could not reset password.',
      });
    } finally {
      setBusyVolKey(null);
    }
  }

  async function handleDelete(mode: 'attendees' | 'event') {
    setDeleting(true);
    setStatus(null);
    try {
      const client = getDataClient();

      for (const att of attendees) {
        await client.models.Attendee.delete(
          { eventId: event.id, studentNumber: att.studentNumber },
          { authMode: 'userPool' }
        );
      }

      // Always delete matching AttendeeContact records as well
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

      // Also clean up any CheckpointMark rows for this event
      try {
        let cpToken: string | null | undefined = undefined;
        do {
          const cpRes = (await client.models.CheckpointMark.list({
            eventId: event.id,
            limit: 500,
            nextToken: cpToken ?? undefined,
            authMode: 'userPool',
          })) as {
            data?: CheckpointMarkRecord[];
            nextToken?: string | null;
          };
          for (const m of cpRes.data ?? []) {
            if (m) {
              await client.models.CheckpointMark.delete(
                { eventId: m.eventId, markKey: m.markKey },
                { authMode: 'userPool' }
              );
            }
          }
          cpToken = cpRes.nextToken;
        } while (cpToken);
      } catch {
        // Non-fatal if no checkpoint marks exist
      }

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
      setStatus({
        type: 'ok',
        text: 'All attendees and contact records deleted for this event.',
      });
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
      <div className="subtabs" role="tablist" aria-label="Admin sections">
        <button
          type="button"
          role="tab"
          aria-selected={section === 'import'}
          onClick={() => {
            setStatus(null);
            setSection('import');
          }}
        >
          Import
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === 'attendees'}
          onClick={() => {
            setStatus(null);
            setSection('attendees');
          }}
        >
          Attendees ({attendees.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === 'checkpoints'}
          onClick={() => {
            setStatus(null);
            setSection('checkpoints');
          }}
        >
          Checkpoints
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === 'export'}
          onClick={() => {
            setStatus(null);
            setSection('export');
          }}
        >
          Export
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === 'volunteers'}
          onClick={() => {
            setStatus(null);
            setSection('volunteers');
          }}
        >
          Volunteers
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={section === 'danger'}
          onClick={() => {
            setStatus(null);
            setSection('danger');
          }}
        >
          Danger zone
        </button>
      </div>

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

      {section === 'import' && (
        <section className="section">
          <h2>Import attendees</h2>

          <ol className="stepper" aria-label="Import steps">
            {IMPORT_STEPS.map((item) => {
              const isDone = importStep > item.step;
              const isActive = importStep === item.step;
              return (
                <li
                  key={item.step}
                  className={`stepper-item${isDone ? ' is-done' : ''}${
                    isActive ? ' is-active' : ''
                  }`}
                  aria-current={isActive ? 'step' : undefined}
                >
                  <span className="stepper-circle">
                    {isDone ? (
                      <svg
                        width="14"
                        height="14"
                        viewBox="0 0 16 16"
                        fill="none"
                        aria-hidden="true"
                      >
                        <path
                          d="M3 8.5L6.5 12L13 4.5"
                          stroke="currentColor"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    ) : (
                      item.step
                    )}
                  </span>
                  <span className="stepper-label">{item.label}</span>
                </li>
              );
            })}
          </ol>

          {importStep === 1 && (
            <div className="stack">
              <p className="muted" style={{ margin: 0 }}>
                Upload a Google Forms export (.csv or .xlsx). Re-importing
                updates details while keeping existing check-ins.
              </p>

              <div className="field" style={{ marginBottom: 0 }}>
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

              {workbook && (
                <div className="stack">
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label htmlFor="workbook-tab">Choose workbook tab</label>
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
                      Continue with tab
                    </button>
                  </div>
                </div>
              )}

              <form onSubmit={handleFetchGoogleSheet} className="stack">
                <div className="banner banner-warn" style={{ marginBottom: 0 }}>
                  Google Sheets link import only works if the sheet is shared as
                  &ldquo;Anyone with the link&rdquo;, which exposes student
                  personal data publicly. Prefer downloading as CSV/XLSX and
                  uploading above.
                </div>

                <div className="field" style={{ marginBottom: 0 }}>
                  <label htmlFor="sheets-link">
                    Or paste Google Sheets link
                  </label>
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
            </div>
          )}

          {importStep === 2 && parsedSheet && mapping && (
            <div className="stack">
              <p className="muted" style={{ margin: 0 }}>
                Confirm which spreadsheet column maps to each field. Only Full
                Name is required.
              </p>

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

              {!mapping.fullName && (
                <div className="banner banner-error" style={{ marginBottom: 0 }}>
                  Select a Full Name column before continuing.
                </div>
              )}

              <div className="row-between">
                <button type="button" onClick={resetImportFlow}>
                  Back
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  disabled={!mapping.fullName}
                  onClick={() => setImportStep(3)}
                >
                  Continue to review
                </button>
              </div>
            </div>
          )}

          {importStep === 3 && prepared && (
            <div className="stack">
              <div className="banner" style={{ marginBottom: 0 }}>
                <strong>Summary:</strong> {prepared.validRows.length} unique
                rows, {prepared.duplicates.length} duplicate group(s),{' '}
                {generatedIdCount} row(s) assigned generated IDs.
                {prepared.skippedTotalRows > 0 &&
                  ` Ignored ${prepared.skippedTotalRows} total/summary row(s).`}
                {prepared.skippedBlankRows > 0 &&
                  ` Ignored ${prepared.skippedBlankRows} blank-name row(s).`}
              </div>

              {prepared.duplicates.length === 0 ? (
                <div className="banner banner-ok" style={{ marginBottom: 0 }}>
                  No duplicate rows detected.
                </div>
              ) : (
                <div className="stack">
                  <h3 style={{ marginTop: 0 }}>Resolve possible duplicates</h3>
                  {prepared.duplicates.map((group) => (
                    <div
                      key={group.key}
                      className="section"
                      style={{ marginBottom: 0 }}
                    >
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

              <div className="row-between">
                <button type="button" onClick={() => setImportStep(2)}>
                  Back
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => setImportStep(4)}
                >
                  Continue to confirm
                </button>
              </div>
            </div>
          )}

          {importStep === 4 && prepared && (
            <div className="stack">
              <div className="banner" style={{ marginBottom: 0 }}>
                Ready to import{' '}
                <strong>{resolvedPreviewRows.length} attendees</strong> into{' '}
                <strong>{event.name}</strong>. Existing check-ins will be
                preserved.
              </div>

              <div className="row-between">
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => setImportStep(3)}
                >
                  Back
                </button>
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
              </div>
            </div>
          )}
        </section>
      )}

      {section === 'attendees' && (
        <AdminAttendeesPanel
          eventId={event.id}
          attendees={attendees}
          onRefetch={onRefetch}
          onGoToImport={() => setSection('import')}
          onStatus={setStatus}
        />
      )}

      {section === 'checkpoints' && (
        <AdminCheckpointsPanel
          event={event}
          onEventUpdated={onEventUpdated}
          onStatus={setStatus}
        />
      )}

      {section === 'export' && (
        <section className="section">
          <h2>Export attendance</h2>
          {attendees.length === 0 ? (
            <div className="empty-state">
              <p className="empty-state-title">Nothing to export yet</p>
              <p className="empty-state-body">
                Import a registration sheet first, then export attendance as CSV
                or XLSX.
              </p>
              <button
                type="button"
                className="btn-primary"
                onClick={() => setSection('import')}
              >
                Go to Import
              </button>
            </div>
          ) : (
            <div className="stack">
              <p className="muted" style={{ margin: 0 }}>
                Exports {attendees.length} rows with original columns plus
                Attendance, Check-in Time, Checked In By, and Walk-in. Cells
                starting with =, +, -, or @ are neutralised.
              </p>
              <div className="row">
                <button
                  type="button"
                  className="btn-primary"
                  disabled={exporting}
                  onClick={() => void handleExport('csv')}
                >
                  {exporting ? 'Exporting...' : 'Export CSV'}
                </button>
                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleExport('xlsx')}
                >
                  {exporting ? 'Exporting...' : 'Export XLSX'}
                </button>
              </div>
            </div>
          )}
        </section>
      )}

      {section === 'volunteers' && (
        <div className="stack">
          {issuedCredential && (
            <div className="credential-box" role="status">
              <div>
                <strong>{issuedCredential.title}</strong>
              </div>
              <div style={{ fontSize: 'var(--text-sm)', marginTop: '4px' }}>
                Share this temporary password privately. They will set their own
                password on first sign-in.
              </div>
              <div className="credential-code">{issuedCredential.password}</div>
              <div className="row" style={{ marginTop: '12px' }}>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(
                      issuedCredential.password
                    );
                  }}
                >
                  Copy password
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() =>
                    onOpenInvite({
                      email: issuedCredential.email,
                      password: issuedCredential.password,
                    })
                  }
                >
                  Show one-time QR &amp; link
                </button>
                <button
                  type="button"
                  className="btn-quiet"
                  onClick={() => setIssuedCredential(null)}
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          <section className="section">
            <div className="row-between" style={{ marginBottom: '12px' }}>
              <h2 style={{ margin: 0 }}>Add volunteer</h2>
              <button type="button" onClick={() => onOpenInvite()}>
                App QR &amp; link
              </button>
            </div>

            <form onSubmit={handleCreateVolunteer} className="stack">
              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="vol-email">Email address</label>
                <input
                  id="vol-email"
                  type="email"
                  required
                  value={newVolEmail}
                  onChange={(e) => setNewVolEmail(e.target.value)}
                  placeholder="volunteer@example.com"
                />
              </div>

              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="vol-name">Name (shown on check-ins)</label>
                <input
                  id="vol-name"
                  type="text"
                  value={newVolName}
                  onChange={(e) => setNewVolName(e.target.value)}
                  placeholder="Kasun"
                />
              </div>

              <div className="field" style={{ marginBottom: 0 }}>
                <label htmlFor="vol-role">Role</label>
                <select
                  id="vol-role"
                  value={newVolRole}
                  onChange={(e) =>
                    setNewVolRole(e.target.value as 'Volunteer' | 'Admin')
                  }
                >
                  <option value="Volunteer">Volunteer (check-in only)</option>
                  <option value="Admin">Admin (full access)</option>
                </select>
              </div>

              <div>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={creatingVol || !newVolEmail.trim()}
                >
                  {creatingVol ? 'Creating account...' : 'Create account'}
                </button>
              </div>
            </form>
          </section>

          <section className="section">
            <div className="row-between" style={{ marginBottom: '12px' }}>
              <h2 style={{ margin: 0 }}>Accounts ({volunteers.length})</h2>
              <button
                type="button"
                className="btn-quiet"
                disabled={loadingVolunteers}
                onClick={() => void loadVolunteers()}
              >
                Refresh
              </button>
            </div>

            {loadingVolunteers ? (
              <div className="empty-state">
                <p className="empty-state-title">Loading accounts...</p>
              </div>
            ) : volunteers.length === 0 ? (
              <div className="empty-state">
                <p className="empty-state-title">No accounts found</p>
                <p className="empty-state-body">
                  Add a volunteer account above to let them sign in on their
                  phone.
                </p>
              </div>
            ) : (
              <div className="attendee-list">
                {volunteers.map((acc) => {
                  const isSelf =
                    acc.username === profile.username ||
                    (acc.email &&
                      profile.email &&
                      acc.email.toLowerCase() === profile.email.toLowerCase());
                  const isBusy = busyVolKey === acc.username;
                  const statusLabel = !acc.enabled
                    ? 'Disabled'
                    : acc.status === 'FORCE_CHANGE_PASSWORD'
                      ? 'First login pending'
                      : 'Active';

                  return (
                    <div key={acc.username} className="volunteer-row">
                      <div className="attendee-main">
                        <div className="attendee-name">
                          {acc.name || acc.email}
                          {isSelf && <span className="attendee-tag">You</span>}
                        </div>
                        <div className="attendee-meta">
                          <span>{acc.email}</span>
                          <span>{acc.role}</span>
                          <span>{statusLabel}</span>
                        </div>
                      </div>

                      <div className="row">
                        <button
                          type="button"
                          className="btn-quiet"
                          disabled={isBusy || !acc.enabled}
                          onClick={() => void handleResetVolunteerPassword(acc)}
                        >
                          Reset password
                        </button>
                        {!isSelf && (
                          <button
                            type="button"
                            className={
                              acc.enabled ? 'btn-danger-outline' : 'btn-quiet'
                            }
                            disabled={isBusy}
                            onClick={() => {
                              if (acc.enabled) {
                                setConfirmDisableVol(acc);
                              } else {
                                void handleToggleVolunteerEnabled(acc, true);
                              }
                            }}
                          >
                            {acc.enabled ? 'Disable' : 'Enable'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

      {section === 'danger' && (
        <div className="stack">
          <section className="section" style={{ marginBottom: 0 }}>
            <h2>{event.archived ? 'Restore archived event' : 'Archive event'}</h2>
            <p className="muted" style={{ marginTop: 0 }}>
              {event.archived
                ? 'This event is hidden from the active Events list. Restoring moves it back to active events.'
                : 'Archiving hides a past event from the active Events list while keeping all attendance and contact records intact.'}
            </p>
            <div className="row">
              <button
                type="button"
                className="btn-quiet"
                disabled={archiving}
                onClick={async () => {
                  setArchiving(true);
                  setStatus(null);
                  try {
                    const nextArchived = !event.archived;
                    const client = getDataClient();
                    const res = await client.models.Event.update(
                      { id: event.id, archived: nextArchived },
                      { authMode: 'userPool' }
                    );
                    if (res.errors && res.errors.length > 0) {
                      throw new Error(res.errors[0].message);
                    }
                    onEventUpdated({ ...event, archived: nextArchived });
                    setStatus({
                      type: 'ok',
                      text: nextArchived
                        ? `Archived "${event.name}".`
                        : `Restored "${event.name}" to active events.`,
                    });
                  } catch (err) {
                    setStatus({
                      type: 'error',
                      text:
                        err instanceof Error
                          ? err.message
                          : 'Could not update archive status.',
                    });
                  } finally {
                    setArchiving(false);
                  }
                }}
              >
                {archiving
                  ? 'Saving...'
                  : event.archived
                    ? 'Restore event'
                    : 'Archive event'}
              </button>
            </div>
          </section>

          <section className="section">
            <h2>Danger zone</h2>
            <p className="muted" style={{ marginTop: 0 }}>
              Permanent actions. Export a backup first. Deleting attendees or an
              event removes both attendee rows and admin-only contact records.
            </p>

            <div className="row">
              <button
                type="button"
                className="btn-danger-outline"
                disabled={deleting || attendees.length === 0}
                onClick={() => setConfirmDeleteMode('attendees')}
              >
                Delete all attendees ({attendees.length})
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
          </section>
        </div>
      )}

      {confirmDeleteMode && (
        <ConfirmDialog
          title={
            confirmDeleteMode === 'event'
              ? `Delete "${event.name}"?`
              : 'Delete all attendees?'
          }
          body={
            confirmDeleteMode === 'event'
              ? `This permanently deletes "${event.name}", all ${attendees.length} attendee rows, and all matching contact records.`
              : `This permanently deletes all ${attendees.length} attendee rows and matching contact records for "${event.name}".`
          }
          confirmLabel="Delete permanently"
          cancelLabel="Cancel"
          destructive
          busy={deleting}
          onConfirm={() => void handleDelete(confirmDeleteMode)}
          onCancel={() => setConfirmDeleteMode(null)}
        />
      )}

      {confirmDisableVol && (
        <ConfirmDialog
          title={`Disable ${confirmDisableVol.name || confirmDisableVol.email}?`}
          body="They will not be able to sign in until you re-enable their account."
          confirmLabel="Disable account"
          cancelLabel="Cancel"
          destructive
          busy={busyVolKey === confirmDisableVol.username}
          onConfirm={() =>
            void handleToggleVolunteerEnabled(confirmDisableVol, false)
          }
          onCancel={() => setConfirmDisableVol(null)}
        />
      )}
    </div>
  );
}
