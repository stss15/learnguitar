import { useLiveQuery } from 'dexie-react-hooks';
import { Link } from '../../app/router';
import type { JournalEntry, PracticeRating } from '../../domain';
import { db } from '../../persistence/database';
import { buildJournalDashboard } from './journalDashboard';
import './journal.css';

const RATING_LABELS = [
  ['Focus', 'focusRating'],
  ['Enjoyment', 'enjoymentRating'],
  ['Progress', 'progressRating'],
] as const;

function dateLabel(date: string): string {
  const parsed = new Date(`${date}T12:00:00`);
  const today = new Date();
  const todayKey = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0'),
  ].join('-');
  if (date === todayKey) return 'Today';
  return parsed.toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: parsed.getFullYear() === today.getFullYear() ? undefined : 'numeric',
  });
}

function timeLabel(value: string): string {
  return new Date(value).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function minuteValue(value: number): string {
  const rounded = Math.round(value * 10) / 10;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1);
}

function Rating({ label, value }: { label: string; value: PracticeRating }) {
  return (
    <div className="journal-rating">
      <span>{label}</span>
      <span aria-label={`${label}: ${value} out of 5`} className="rating-stars">
        {Array.from({ length: 5 }, (_, index) => (
          <i aria-hidden="true" className={index < value ? 'filled' : ''} key={index}>★</i>
        ))}
      </span>
    </div>
  );
}

function hasReflection(entry: JournalEntry): entry is JournalEntry & {
  focusRating: PracticeRating;
  enjoymentRating: PracticeRating;
  progressRating: PracticeRating;
} {
  return Boolean(
    entry.focusRating
    && entry.enjoymentRating
    && entry.progressRating,
  );
}

export function JournalPage() {
  const entries = useLiveQuery(
    () => db.journalEntries.orderBy('startedAt').reverse().toArray(),
    [],
    [],
  );
  const libraryItems = useLiveQuery(() => db.libraryItems.toArray(), [], []);
  const metrics = buildJournalDashboard(entries, libraryItems);
  const recentEntries = entries.slice(0, 8);
  const hasHistory = entries.length > 0;
  const streakMessage = metrics.currentStreak > 1
    ? `${metrics.currentStreak} practice days in a row.`
    : metrics.currentStreak === 1
      ? 'Practice recorded. Every steady run begins with one day.'
      : 'The next completed session starts a fresh run.';

  return (
    <div className="page journal-page">
      <header className="page-heading journal-heading">
        <div>
          <span className="eyebrow">Journal</span>
          <h1>Your playing, at a glance.</h1>
          <p>Six facts from practice saved in this browser. No points and no hidden scoring.</p>
        </div>
      </header>

      {hasHistory ? (
      <section aria-label="Practice overview" className="journal-dashboard">
        <div className="journal-stat primary-stat">
          <strong>{minuteValue(metrics.totalMinutes)}</strong>
          <span>minutes practised</span>
        </div>
        <div className="journal-stat streak-stat">
          <strong>{metrics.currentStreak}</strong>
          <span>day streak</span>
        </div>
        <div className="journal-stat">
          <strong>{metrics.distinctDays}</strong>
          <span>playing days</span>
        </div>
        <div className="journal-stat">
          <strong>{metrics.riffsLearned}</strong>
          <span>riffs learned</span>
        </div>
        <div className="journal-stat">
          <strong>{metrics.solosLearned}</strong>
          <span>solos learned</span>
        </div>
        <div className="journal-stat">
          <strong>{metrics.songsLearned}</strong>
          <span>songs learned</span>
        </div>
      </section>
      ) : (
        <section className="journal-first-run surface" aria-label="Getting started">
          <div>
            <span className="eyebrow">Nothing recorded yet</span>
            <h2>This fills itself in as you play.</h2>
            <p>
              Finish a guided session and this page starts tracking minutes practised, your
              run of playing days, and the riffs, solos and songs you can hold on to.
            </p>
            <Link className="button" to="/today">Plan today’s session <span aria-hidden="true">→</span></Link>
          </div>
          <ul aria-hidden="true" className="journal-preview-stats">
            <li><strong>—</strong><span>minutes practised</span></li>
            <li><strong>—</strong><span>day streak</span></li>
            <li><strong>—</strong><span>playing days</span></li>
          </ul>
        </section>
      )}

      {hasHistory ? <p className="streak-message" role="status">{streakMessage}</p> : null}

      {hasHistory ? (
      <section className="recent-sessions">
        <header>
          <div><span className="eyebrow">Recent</span><h2>Session reflections</h2></div>
          <span>{entries.length} saved</span>
        </header>
        <ol>
          {recentEntries.map((entry) => (
              <li className="recent-session surface" key={entry.id}>
                <div className="session-when">
                  <time dateTime={entry.date}>{dateLabel(entry.date)}</time>
                  <span>{timeLabel(entry.startedAt)}–{timeLabel(entry.endedAt)}</span>
                  <strong>{minuteValue(entry.totalDurationMinutes)} min</strong>
                </div>
                <div className="session-reflection">
                  {hasReflection(entry) ? (
                    <div className="journal-ratings">
                      {RATING_LABELS.map(([label, key]) => (
                        <Rating key={key} label={label} value={entry[key]} />
                      ))}
                    </div>
                  ) : <span className="no-reflection">No ratings saved for this earlier entry</span>}
                  {entry.note ? <blockquote>{entry.note}</blockquote> : null}
                </div>
            </li>
          ))}
        </ol>
      </section>
      ) : null}
    </div>
  );
}
