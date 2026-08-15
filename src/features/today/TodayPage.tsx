import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Link, useNavigate } from '../../app/router';
import type { Routine } from '../../domain';
import { PracticeRail, SegmentedRoutineBar, type RoutineBarSegment } from '../../components';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { db } from '../../persistence/database';
import { defaultRoutine } from '../../persistence/defaults';
import { adjustAdjacentPercentages, allocateRoutineMinutes } from '../../session/allocation';
import { useApp } from '../../app/AppProvider';
import {
  buildDirectedSessionBlocks,
  recommendedActivityTitle,
} from '../session/sessionPlan';
import { buildTodaySummary, todayGreeting, todayStreakLine } from './todaySummary';
import './today.css';

const durationPresets = [15, 20, 30, 45, 60];

function weekdayInitial(dateKey: string): string {
  return new Date(`${dateKey}T12:00:00`).toLocaleDateString(undefined, { weekday: 'narrow' });
}

function dayLabel(dateKey: string, isToday: boolean): string {
  if (isToday) return 'Today';
  return new Date(`${dateKey}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long' });
}

export function TodayPage() {
  const navigate = useNavigate();
  const { activeSession, startSession } = useApp();
  const routines = useLiveQuery(() => db.routines.orderBy('updatedAt').reverse().toArray(), [], [defaultRoutine]);
  const libraryItems = useLiveQuery(() => db.libraryItems.orderBy('sortOrder').toArray(), [], []);
  // Bounded to the most recent sessions: enough history for any live streak,
  // without reading a growing table on every render of the home screen.
  const recentEntries = useLiveQuery(
    () => db.journalEntries.orderBy('startedAt').reverse().limit(400).toArray(),
    [],
    [],
  );
  const [duration, setDuration] = useState(30);
  const [customDuration, setCustomDuration] = useState('30');
  const [customSelected, setCustomSelected] = useState(false);
  const [selectedRoutineId, setSelectedRoutineId] = useState(defaultRoutine.id);
  const selectedRoutine = routines.find((routine) => routine.id === selectedRoutineId) ?? routines[0] ?? defaultRoutine;
  const [draftRoutine, setDraftRoutine] = useState<Routine>();
  const [isAdjusting, setIsAdjusting] = useState(false);
  const [isNamingPlan, setIsNamingPlan] = useState(false);
  const [newPlanName, setNewPlanName] = useState('');
  const newPlanInputRef = useRef<HTMLInputElement>(null);
  const adjustDialogRef = useDialogFocus<HTMLElement>(isAdjusting, () => { setIsNamingPlan(false); setIsAdjusting(false); });
  const routine = draftRoutine?.id === selectedRoutine.id ? draftRoutine : selectedRoutine;
  const allocated = useMemo(() => allocateRoutineMinutes(routine.blocks, duration), [duration, routine]);
  const directedBlocks = useMemo(() => buildDirectedSessionBlocks(allocated), [allocated]);
  const summary = useMemo(
    () => buildTodaySummary(recentEntries, libraryItems),
    [libraryItems, recentEntries],
  );
  const peakDayMinutes = Math.max(...summary.week.map((day) => day.minutes), 1);

  // Put the caret in the name field with the suggested name selected, ready to overtype.
  useEffect(() => {
    if (!isNamingPlan) return;
    newPlanInputRef.current?.focus();
    newPlanInputRef.current?.select();
  }, [isNamingPlan]);

  const chooseDuration = (minutes: number) => {
    setDuration(minutes);
    setCustomDuration(String(minutes));
    setCustomSelected(false);
  };

  const applyCustomDuration = (value: string) => {
    setCustomDuration(value);
    const number = Math.round(Number(value));
    if (Number.isFinite(number)) setDuration(Math.max(10, Math.min(180, number)));
  };

  const adjustBoundary = (boundaryIndex: number, delta: number) => {
    setDraftRoutine({
      ...routine,
      blocks: adjustAdjacentPercentages(routine.blocks, boundaryIndex, delta),
      updatedAt: new Date().toISOString(),
    });
  };

  const applySegments = (segments: RoutineBarSegment[]) => {
    setDraftRoutine({
      ...routine,
      blocks: routine.blocks.map((block) => ({ ...block, percentage: segments.find((segment) => segment.id === block.id)?.percentage ?? block.percentage })),
      updatedAt: new Date().toISOString(),
    });
  };

  const saveRoutine = async () => {
    await db.routines.put({ ...routine, updatedAt: new Date().toISOString() });
    setDraftRoutine(undefined);
    setIsAdjusting(false);
  };

  const saveAsNew = async () => {
    const name = newPlanName.trim();
    if (!name) return;
    const now = new Date().toISOString();
    const created: Routine = {
      ...routine,
      id: `routine-${crypto.randomUUID()}`,
      name,
      isDefault: false,
      createdAt: now,
      updatedAt: now,
      blocks: routine.blocks.map((block) => ({ ...block, id: `block-${crypto.randomUUID()}` })),
    };
    await db.routines.put(created);
    setSelectedRoutineId(created.id);
    setDraftRoutine(undefined);
    setIsNamingPlan(false);
    setIsAdjusting(false);
  };

  const closeAdjustDialog = () => {
    setDraftRoutine(undefined);
    setIsNamingPlan(false);
    setIsAdjusting(false);
  };

  const startNamingPlan = () => {
    setNewPlanName(`${routine.name} copy`);
    setIsNamingPlan(true);
  };

  const begin = async () => {
    if (activeSession) {
      navigate(`/session/${activeSession.id}`);
      return;
    }
    const session = await startSession(routine, duration);
    navigate(`/session/${session.id}`);
  };

  return (
    <div className="page today-page">
      <header className="today-heading">
        <div>
          <span className="eyebrow">Today</span>
          <h1>{todayGreeting(summary)}</h1>
          <p className="today-streak-line">{todayStreakLine(summary)}</p>
        </div>
        <div className="today-heading-actions">
          <Link className="button secondary compact" to="/practice/tuner">Tune first</Link>
        </div>
      </header>

      <section className="today-director surface" aria-labelledby="time-heading">
        <div className="today-time-panel">
          <div className="today-week">
            <div className="today-week-stats">
              <div className="today-stat">
                <strong>{summary.streak}</strong>
                <span>day run</span>
              </div>
              <div className="today-stat">
                <strong>{Math.round(summary.weeklyMinutes)}</strong>
                <span>min this week</span>
              </div>
            </div>
            <ol className="week-strip">
              {summary.week.map((day) => (
                <li
                  className={`week-day${day.isToday ? ' is-today' : ''}${day.minutes > 0 ? ' is-played' : ''}`}
                  key={day.dateKey}
                >
                  <span className="sr-only">
                    {dayLabel(day.dateKey, day.isToday)}: {day.minutes > 0 ? `${Math.round(day.minutes)} minutes` : 'no practice'}
                  </span>
                  <span aria-hidden="true" className="week-track">
                    {day.minutes > 0 ? (
                      <span
                        className="week-bar"
                        style={{ height: `${14 + 86 * (day.minutes / peakDayMinutes)}%` }}
                      />
                    ) : null}
                  </span>
                  <span aria-hidden="true" className="week-initial">{weekdayInitial(day.dateKey)}</span>
                </li>
              ))}
            </ol>
          </div>

          <fieldset className="duration-fieldset">
            <legend id="time-heading">How long have you got?</legend>
            <div className="radio-group">
              {durationPresets.map((minutes) => (
                <label className="radio-choice" key={minutes}>
                  <input checked={!customSelected && duration === minutes} name="duration" onChange={() => chooseDuration(minutes)} type="radio" />
                  <span>{minutes}</span>
                </label>
              ))}
              <label className="radio-choice custom-choice">
                <input checked={customSelected} name="duration" onChange={() => setCustomSelected(true)} type="radio" />
                <span>Custom</span>
              </label>
            </div>
            {customSelected ? (
              <label className="custom-duration field">
                <span>Minutes</span>
                <input max="180" min="10" onChange={(event) => applyCustomDuration(event.target.value)} type="number" value={customDuration} />
              </label>
            ) : null}
          </fieldset>

          {summary.resumeItem ? (
            <Link
              aria-label={`In progress: ${summary.resumeItem.title} by ${summary.resumeItem.artist}. Open your music.`}
              className="today-resume"
              to="/library"
            >
              <span aria-hidden="true" className="eyebrow">In progress</span>
              <strong>{summary.resumeItem.title}</strong>
              <span className="today-resume-meta">{summary.resumeItem.artist}</span>
            </Link>
          ) : null}
        </div>

        <div className="today-plan-panel">
          <div className="today-plan-heading">
            <div>
              <span className="eyebrow">Session plan · {duration} min</span>
              <h2>{routine.name}</h2>
            </div>
            <button className="button tertiary compact" onClick={() => setIsAdjusting(true)} type="button">Adjust plan</button>
          </div>

          <PracticeRail ariaLabel={`${routine.name} session allocation`} segments={directedBlocks.map((block) => ({
            id: block.blockId,
            label: block.role === 'warm-up' ? 'Warm-up' : block.role === 'technique' ? 'Scale' : block.role === 'music' ? 'Music' : 'Finish',
            percentage: block.plannedSeconds / (duration * 60) * 100,
          }))} />

          <ol className="directed-plan-list">
            {directedBlocks.map((block, index) => (
              <li key={block.blockId}>
                <span className="routine-index" aria-hidden="true">{index + 1}</span>
                <div>
                  <strong>{block.title}</strong>
                  <span>{recommendedActivityTitle(block, libraryItems)}</span>
                </div>
                <time>{Math.round(block.plannedSeconds / 60)} min</time>
              </li>
            ))}
          </ol>

          <div className="today-primary-row">
            <button className="button today-start" onClick={() => void begin()} type="button">
              {activeSession ? 'Resume practice' : 'Start practice'} <span aria-hidden="true">→</span>
            </button>
          </div>
        </div>
      </section>

      {isAdjusting ? (
        <div className="dialog-backdrop">
          <section aria-labelledby="adjust-plan-title" aria-modal="true" className="dialog routine-dialog" ref={adjustDialogRef} role="dialog" tabIndex={-1}>
            <div className="section-heading">
              <div>
                <span className="eyebrow">Optional</span>
                <h2 id="adjust-plan-title">{isNamingPlan ? 'Save as a new plan' : 'Adjust the balance'}</h2>
              </div>
              <button aria-label="Close plan adjustments" className="icon-button" onClick={closeAdjustDialog} type="button">×</button>
            </div>

            {isNamingPlan ? (
              <form className="name-plan-step" onSubmit={(event) => { event.preventDefault(); void saveAsNew(); }}>
                <p className="muted">Keeps “{selectedRoutine.name}” as it was and stores this balance under a new name.</p>
                <label className="field">
                  <span>Plan name</span>
                  <input maxLength={60} onChange={(event) => setNewPlanName(event.target.value)} ref={newPlanInputRef} value={newPlanName} />
                </label>
                <div className="button-row dialog-actions">
                  <button className="button" disabled={!newPlanName.trim()} type="submit">Create plan</button>
                  <button className="button secondary" onClick={() => setIsNamingPlan(false)} type="button">Back</button>
                </div>
              </form>
            ) : (
            <>
            <label className="field" htmlFor="routine-select"><span>Saved routine</span>
              <select id="routine-select" onChange={(event) => { setSelectedRoutineId(event.target.value); setDraftRoutine(undefined); }} value={selectedRoutine.id}>
                {routines.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
            <SegmentedRoutineBar
              ariaLabel={`${routine.name} routine allocation`}
              minPercentage={5}
              onChange={applySegments}
              segments={allocated.map((block) => ({ id: block.id, label: block.title, percentage: block.percentage, minutes: block.minutes }))}
            />
            <div className="routine-adjuster" aria-label="Adjust routine percentages">
              {routine.blocks.slice(0, -1).map((block, index) => (
                <div className="boundary-control" key={block.id}>
                  <span>{block.title} / {routine.blocks[index + 1].title}</span>
                  <div className="button-row">
                    <button aria-label={`Give 5 percent more to ${routine.blocks[index + 1].title}`} className="icon-button" onClick={() => adjustBoundary(index, -5)} type="button">−</button>
                    <span className="mono">{routine.blocks[index].percentage}% / {routine.blocks[index + 1].percentage}%</span>
                    <button aria-label={`Give 5 percent more to ${block.title}`} className="icon-button" onClick={() => adjustBoundary(index, 5)} type="button">+</button>
                  </div>
                </div>
              ))}
            </div>
            <div className="button-row dialog-actions">
              <button className="button" onClick={() => void saveRoutine()} type="button">Save plan</button>
              <button className="button secondary" onClick={startNamingPlan} type="button">Save as new</button>
              <button className="button secondary" onClick={closeAdjustDialog} type="button">Cancel</button>
            </div>
            </>
            )}
          </section>
        </div>
      ) : null}
    </div>
  );
}
