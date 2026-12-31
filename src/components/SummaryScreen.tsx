import { useMemo } from 'react';
import {
  normalizeFoodCategory,
  normalizeGenderCategory,
} from '../lib/normalize';
import { useAnimatedNumber } from '../hooks/useAnimatedNumber';
import type { ActiveDrilldownFilter, AttendeeRecord } from '../types/models';

interface SummaryScreenProps {
  attendees: AttendeeRecord[];
  loading: boolean;
  isAdmin?: boolean;
  onDrilldown: (filter: ActiveDrilldownFilter) => void;
  onGoToCheckIn?: () => void;
  onGoToImport?: () => void;
}

interface BucketRow {
  label: string;
  registered: number;
  present: number;
}

export function SummaryScreen({
  attendees,
  loading,
  isAdmin = false,
  onDrilldown,
  onGoToCheckIn,
  onGoToImport,
}: SummaryScreenProps) {
  const stats = useMemo(() => {
    const registered = attendees.filter((a) => !a.walkIn);
    const walkIns = attendees.filter((a) => a.walkIn);
    const present = attendees.filter((a) => a.present);
    const notArrived = attendees.filter((a) => !a.present);

    const rsvpYes = registered.filter((a) => a.rsvp === 'Yes');
    const rsvpNo = registered.filter((a) => a.rsvp === 'No');
    const rsvpNoReply = registered.filter(
      (a) => !a.rsvp || a.rsvp === 'No reply'
    );
    const rsvpOther = registered.filter((a) => a.rsvp === 'Other');

    const foodMap = new Map<string, BucketRow>();
    const genderMap = new Map<string, BucketRow>();

    for (const att of attendees) {
      const foodCat = normalizeFoodCategory(att.foodPreference);
      const foodEntry = foodMap.get(foodCat) ?? {
        label: foodCat,
        registered: 0,
        present: 0,
      };
      foodEntry.registered += 1;
      if (att.present) foodEntry.present += 1;
      foodMap.set(foodCat, foodEntry);

      const genderCat = normalizeGenderCategory(att.gender);
      const genderEntry = genderMap.get(genderCat) ?? {
        label: genderCat,
        registered: 0,
        present: 0,
      };
      genderEntry.registered += 1;
      if (att.present) genderEntry.present += 1;
      genderMap.set(genderCat, genderEntry);
    }

    const sortBuckets = (map: Map<string, BucketRow>) =>
      Array.from(map.values()).sort((a, b) => {
        if (a.label === 'Other') return 1;
        if (b.label === 'Other') return -1;
        if (a.label === 'Unspecified') return 1;
        if (b.label === 'Unspecified') return -1;
        return b.registered - a.registered || a.label.localeCompare(b.label);
      });

    const presentPct =
      attendees.length > 0
        ? Math.round((present.length / attendees.length) * 100)
        : 0;

    return {
      registeredCount: registered.length,
      walkInsCount: walkIns.length,
      presentCount: present.length,
      notArrivedCount: notArrived.length,
      presentPct,
      rsvpYesCount: rsvpYes.length,
      rsvpNoCount: rsvpNo.length,
      rsvpNoReplyCount: rsvpNoReply.length,
      rsvpOtherCount: rsvpOther.length,
      foodRows: sortBuckets(foodMap),
      genderRows: sortBuckets(genderMap),
    };
  }, [attendees]);

  const animPresent = useAnimatedNumber(stats.presentCount);
  const animNotArrived = useAnimatedNumber(stats.notArrivedCount);
  const animRegistered = useAnimatedNumber(stats.registeredCount);
  const animWalkIns = useAnimatedNumber(stats.walkInsCount);
  const animPct = useAnimatedNumber(stats.presentPct);

  if (loading) {
    return (
      <div className="empty-state">
        <p className="empty-state-title">Loading summary...</p>
      </div>
    );
  }

  if (attendees.length === 0) {
    return (
      <div className="empty-state">
        <p className="empty-state-title">No attendance data yet</p>
        <p className="empty-state-body">
          {isAdmin
            ? 'Import a registration sheet in Admin or add a walk-in on Check-in to see counts.'
            : 'Check in a walk-in or wait for your admin to import the attendee list.'}
        </p>
        <div className="row">
          {isAdmin && onGoToImport && (
            <button
              type="button"
              className="btn-primary"
              onClick={onGoToImport}
            >
              Import attendees
            </button>
          )}
          {onGoToCheckIn && (
            <button type="button" onClick={onGoToCheckIn}>
              Go to Check-in
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="stack">
      <p className="muted" style={{ margin: 0 }}>
        Tap any number to filter the Check-in list.
      </p>

      <div className="stat-strip" role="group" aria-label="Attendance summary">
        <button
          type="button"
          className="stat-cell"
          onClick={() =>
            onDrilldown({
              label: 'Present',
              predicate: (a) => a.present,
            })
          }
        >
          <span className="stat-cell-label">Present</span>
          <span className="stat-cell-value is-present">
            {animPresent}
          </span>
          <span className="stat-cell-sub">{animPct}% of total</span>
        </button>

        <button
          type="button"
          className="stat-cell"
          onClick={() =>
            onDrilldown({
              label: 'Not arrived',
              predicate: (a) => !a.present,
            })
          }
        >
          <span className="stat-cell-label">Not arrived</span>
          <span className="stat-cell-value">{animNotArrived}</span>
          <span className="stat-cell-sub">Remaining</span>
        </button>

        <button
          type="button"
          className="stat-cell"
          onClick={() =>
            onDrilldown({
              label: 'Registered',
              predicate: (a) => !a.walkIn,
            })
          }
        >
          <span className="stat-cell-label">Registered</span>
          <span className="stat-cell-value">{animRegistered}</span>
          <span className="stat-cell-sub">From sheet</span>
        </button>

        <button
          type="button"
          className="stat-cell"
          onClick={() =>
            onDrilldown({
              label: 'Walk-ins',
              predicate: (a) => a.walkIn,
            })
          }
        >
          <span className="stat-cell-label">Walk-ins</span>
          <span className="stat-cell-value">{animWalkIns}</span>
          <span className="stat-cell-sub">Added at desk</span>
        </button>
      </div>

      <section className="section">
        <h2>RSVP (registered)</h2>
        <div className="stat-grid" style={{ marginBottom: 0 }}>
          <button
            type="button"
            className="stat-btn"
            onClick={() =>
              onDrilldown({
                label: 'RSVP: Yes',
                predicate: (a) => !a.walkIn && a.rsvp === 'Yes',
              })
            }
          >
            <span>RSVP Yes</span>
            <strong>{stats.rsvpYesCount}</strong>
          </button>

          <button
            type="button"
            className="stat-btn"
            onClick={() =>
              onDrilldown({
                label: 'RSVP: No',
                predicate: (a) => !a.walkIn && a.rsvp === 'No',
              })
            }
          >
            <span>RSVP No</span>
            <strong>{stats.rsvpNoCount}</strong>
          </button>

          <button
            type="button"
            className="stat-btn"
            onClick={() =>
              onDrilldown({
                label: 'RSVP: No reply',
                predicate: (a) =>
                  !a.walkIn && (!a.rsvp || a.rsvp === 'No reply'),
              })
            }
          >
            <span>RSVP No reply</span>
            <strong>{stats.rsvpNoReplyCount}</strong>
          </button>

          {stats.rsvpOtherCount > 0 && (
            <button
              type="button"
              className="stat-btn"
              onClick={() =>
                onDrilldown({
                  label: 'RSVP: Other',
                  predicate: (a) => !a.walkIn && a.rsvp === 'Other',
                })
              }
            >
              <span>RSVP Other</span>
              <strong>{stats.rsvpOtherCount}</strong>
            </button>
          )}
        </div>
      </section>

      <section className="section">
        <h2>Food preference</h2>
        <div className="table-scroll">
          <table className="stat-table" style={{ marginBottom: 0 }}>
            <thead>
              <tr>
                <th>Preference</th>
                <th>Registered</th>
                <th>Present</th>
              </tr>
            </thead>
            <tbody>
              {stats.foodRows.map((row) => (
                <tr key={row.label}>
                  <td>{row.label}</td>
                  <td>
                    <button
                      type="button"
                      className="stat-btn"
                      onClick={() =>
                        onDrilldown({
                          label: `Food: ${row.label} (all)`,
                          predicate: (a) =>
                            normalizeFoodCategory(a.foodPreference) === row.label,
                        })
                      }
                    >
                      <span>View</span>
                      <strong>{row.registered}</strong>
                    </button>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="stat-btn"
                      onClick={() =>
                        onDrilldown({
                          label: `Food: ${row.label} (present)`,
                          predicate: (a) =>
                            a.present &&
                            normalizeFoodCategory(a.foodPreference) === row.label,
                        })
                      }
                    >
                      <span>View</span>
                      <strong>{row.present}</strong>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="section">
        <h2>Gender</h2>
        <div className="table-scroll">
          <table className="stat-table" style={{ marginBottom: 0 }}>
            <thead>
              <tr>
                <th>Gender</th>
                <th>Registered</th>
                <th>Present</th>
              </tr>
            </thead>
            <tbody>
              {stats.genderRows.map((row) => (
                <tr key={row.label}>
                  <td>{row.label}</td>
                  <td>
                    <button
                      type="button"
                      className="stat-btn"
                      onClick={() =>
                        onDrilldown({
                          label: `Gender: ${row.label} (all)`,
                          predicate: (a) =>
                            normalizeGenderCategory(a.gender) === row.label,
                        })
                      }
                    >
                      <span>View</span>
                      <strong>{row.registered}</strong>
                    </button>
                  </td>
                  <td>
                    <button
                      type="button"
                      className="stat-btn"
                      onClick={() =>
                        onDrilldown({
                          label: `Gender: ${row.label} (present)`,
                          predicate: (a) =>
                            a.present &&
                            normalizeGenderCategory(a.gender) === row.label,
                        })
                      }
                    >
                      <span>View</span>
                      <strong>{row.present}</strong>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
