import { useState, type FormEvent } from 'react';
import { getDataClient } from '../lib/amplify';
import {
  DEFAULT_WALKIN_FIELDS,
  type EventRecord,
  type WalkInFieldKey,
} from '../types/models';

const WALKIN_FIELD_OPTIONS: {
  key: WalkInFieldKey;
  label: string;
  hint: string;
}[] = [
  {
    key: 'studentNumber',
    label: 'Student number',
    hint: 'Auto-generated if left blank',
  },
  {
    key: 'foodPreference',
    label: 'Food preference',
    hint: 'Shown in Meal counts & Summary',
  },
  {
    key: 'gender',
    label: 'Gender',
    hint: 'Shown in Summary breakdown',
  },
  {
    key: 'email',
    label: 'Email address',
    hint: 'Write-only for volunteers; readable by admins only',
  },
  {
    key: 'phone',
    label: 'Phone number',
    hint: 'Write-only for volunteers; readable by admins only',
  },
];

interface AdminCheckpointsPanelProps {
  event: EventRecord;
  onEventUpdated: (event: EventRecord) => void;
  onStatus: (status: { type: 'ok' | 'warn' | 'error'; text: string }) => void;
}

const PRESET_CHECKPOINTS = [
  'Lunch',
  'Refreshments',
  'T-Shirt',
  'Workshop A',
  'Certificate',
];

export function AdminCheckpointsPanel({
  event,
  onEventUpdated,
  onStatus,
}: AdminCheckpointsPanelProps) {
  const [newName, setNewName] = useState('');
  const [saving, setSaving] = useState(false);
  const [savingFields, setSavingFields] = useState(false);

  const currentCheckpoints = (event.checkpoints ?? []).filter(
    (c): c is string => Boolean(c && c.trim())
  );

  const activeWalkInFields: WalkInFieldKey[] =
    event.walkInFields != null
      ? (event.walkInFields.filter(Boolean) as WalkInFieldKey[])
      : DEFAULT_WALKIN_FIELDS;

  async function handleToggleWalkInField(key: WalkInFieldKey) {
    const exists = activeWalkInFields.includes(key);
    const next = exists
      ? activeWalkInFields.filter((k) => k !== key)
      : [...activeWalkInFields, key];

    setSavingFields(true);
    try {
      const client = getDataClient();
      const res = await client.models.Event.update(
        { id: event.id, walkInFields: next },
        { authMode: 'userPool' }
      );
      if (res.errors && res.errors.length > 0) {
        throw new Error(res.errors[0].message);
      }
      onEventUpdated({ ...event, walkInFields: next });
      onStatus({ type: 'ok', text: 'Updated walk-in form fields.' });
    } catch (err) {
      onStatus({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Could not update walk-in fields.',
      });
    } finally {
      setSavingFields(false);
    }
  }

  async function saveCheckpoints(next: string[], message: string) {
    setSaving(true);
    try {
      const client = getDataClient();
      const res = await client.models.Event.update(
        { id: event.id, checkpoints: next },
        { authMode: 'userPool' }
      );
      if (res.errors && res.errors.length > 0) {
        throw new Error(res.errors[0].message);
      }
      onEventUpdated({ ...event, checkpoints: next });
      onStatus({ type: 'ok', text: message });
    } catch (err) {
      onStatus({
        type: 'error',
        text:
          err instanceof Error
            ? err.message
            : 'Could not update checkpoints.',
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleAdd(rawName: string) {
    const trimmed = rawName.trim();
    if (!trimmed) return;
    if (trimmed.toLowerCase() === 'registration') {
      onStatus({
        type: 'warn',
        text: 'Registration is always included as the primary check-in.',
      });
      return;
    }
    if (
      currentCheckpoints.some(
        (c) => c.toLowerCase() === trimmed.toLowerCase()
      )
    ) {
      onStatus({
        type: 'warn',
        text: `"${trimmed}" is already added.`,
      });
      return;
    }

    const next = [...currentCheckpoints, trimmed];
    setNewName('');
    await saveCheckpoints(next, `Added checkpoint "${trimmed}".`);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    await handleAdd(newName);
  }

  async function handleRemove(name: string) {
    const next = currentCheckpoints.filter((c) => c !== name);
    await saveCheckpoints(next, `Removed checkpoint "${name}".`);
  }

  const unusedPresets = PRESET_CHECKPOINTS.filter(
    (preset) =>
      !currentCheckpoints.some(
        (c) => c.toLowerCase() === preset.toLowerCase()
      )
  );

  return (
    <div className="stack">
      <section className="section" style={{ marginBottom: 0 }}>
        <h2>Walk-in form fields</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Full name is always required. Choose which extra fields volunteers see
          when adding a walk-in for this event.
        </p>

        <div className="attendee-list">
          {WALKIN_FIELD_OPTIONS.map((opt) => {
            const checked = activeWalkInFields.includes(opt.key);
            return (
              <label key={opt.key} className="admin-edit-row" style={{ cursor: 'pointer' }}>
                <div className="admin-edit-summary">
                  <div className="attendee-main">
                    <div className="attendee-name">{opt.label}</div>
                    <div className="attendee-meta">{opt.hint}</div>
                  </div>
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={savingFields}
                    onChange={() => void handleToggleWalkInField(opt.key)}
                    style={{ width: '18px', height: '18px', accentColor: 'var(--present)' }}
                  />
                </div>
              </label>
            );
          })}
        </div>
      </section>

      <section className="section">
        <h2>Session checkpoints</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        Registration is always the primary check-in. Add extra checkpoints
        (such as Lunch, T-Shirt, or Workshops) to track multiple sessions on the
        same attendee list.
      </p>

      <div className="attendee-list" style={{ marginBottom: '16px' }}>
        <div className="admin-edit-row">
          <div className="admin-edit-summary">
            <div className="attendee-main">
              <div className="attendee-name">Registration</div>
              <div className="attendee-meta">Primary attendance check-in</div>
            </div>
            <span className="attendee-tag">Default</span>
          </div>
        </div>

        {currentCheckpoints.map((cp) => (
          <div key={cp} className="admin-edit-row">
            <div className="admin-edit-summary">
              <div className="attendee-main">
                <div className="attendee-name">{cp}</div>
                <div className="attendee-meta">Custom session checkpoint</div>
              </div>
              <button
                type="button"
                className="btn-quiet"
                style={{ minHeight: '36px', padding: '0 12px' }}
                disabled={saving}
                onClick={() => void handleRemove(cp)}
              >
                Remove
              </button>
            </div>
          </div>
        ))}
      </div>

      <form onSubmit={(e) => void handleSubmit(e)} className="stack">
        <div className="field" style={{ marginBottom: 0 }}>
          <label htmlFor="new-checkpoint">Add checkpoint</label>
          <div className="row">
            <input
              id="new-checkpoint"
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g. Lunch, Workshop B, Swag kit"
              style={{ flex: 1, minWidth: '180px' }}
            />
            <button
              type="submit"
              className="btn-primary"
              disabled={saving || !newName.trim()}
            >
              {saving ? 'Saving...' : 'Add'}
            </button>
          </div>
        </div>

        {unusedPresets.length > 0 && (
          <div className="row">
            <span className="muted">Quick add:</span>
            {unusedPresets.map((preset) => (
              <button
                key={preset}
                type="button"
                className="btn-quiet"
                style={{ minHeight: '36px', padding: '0 12px' }}
                disabled={saving}
                onClick={() => void handleAdd(preset)}
              >
                + {preset}
              </button>
            ))}
          </div>
        )}
      </form>
      </section>
    </div>
  );
}
