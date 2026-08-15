import { lazy, Suspense } from 'react';
import { useApp } from './AppProvider';
import { AppShell } from './AppShell';
import { useLocation } from './router';
import './app.css';

const TodayPage = lazy(() => import('../features/today/TodayPage').then((module) => ({ default: module.TodayPage })));
const LearnPage = lazy(() => import('../features/learn/LearnPage').then((module) => ({ default: module.LearnPage })));
const PracticePage = lazy(() => import('../features/practice/PracticePage').then((module) => ({ default: module.PracticePage })));
const TunerPage = lazy(() => import('../features/tuner/TunerPage').then((module) => ({ default: module.TunerPage })));
const RhythmWarmupPage = lazy(() => import('../features/rhythm/RhythmWarmupPage').then((module) => ({ default: module.RhythmWarmupPage })));
const EarTrainingPage = lazy(() => import('../features/ear/EarTrainingPage').then((module) => ({ default: module.EarTrainingPage })));
const LibraryPage = lazy(() => import('../features/library/LibraryPage').then((module) => ({ default: module.LibraryPage })));
const JournalPage = lazy(() => import('../features/journal/JournalPage').then((module) => ({ default: module.JournalPage })));
const SettingsPage = lazy(() => import('../features/settings/SettingsPage').then((module) => ({ default: module.SettingsPage })));
const FocusSessionPage = lazy(() => import('../features/session/FocusSessionPage').then((module) => ({ default: module.FocusSessionPage })));

function RouteLoading({ fullScreen = false }: { fullScreen?: boolean }) {
  const content = (
    <>
      <span className="startup-mark" aria-hidden="true">≋</span>
      <p>Opening this practice space…</p>
    </>
  );
  return fullScreen ? (
    <main className="startup-state" id="main-content" aria-busy="true" aria-live="polite">{content}</main>
  ) : (
    <section className="route-loading" aria-busy="true" role="status">{content}</section>
  );
}

export function App() {
  const { loading, error } = useApp();
  const { pathname } = useLocation();

  if (loading) {
    return (
      <main className="startup-state" aria-busy="true">
        <span className="startup-mark" aria-hidden="true">≋</span>
        <p>Opening your practice space…</p>
      </main>
    );
  }

  const page = pathname === '/learn' ? <LearnPage />
    : pathname === '/practice/tuner' ? <TunerPage />
      : pathname === '/practice/rhythm' ? <RhythmWarmupPage />
        : pathname === '/practice' ? <PracticePage />
          : pathname === '/ear-training' ? <EarTrainingPage />
            : pathname === '/library' ? <LibraryPage />
              : pathname === '/journal' ? <JournalPage />
                : pathname === '/settings' ? <SettingsPage />
                  : <TodayPage />;

  const inFocusedSession = pathname.startsWith('/session/');
  return (
    <>
      {error ? <div className="storage-warning" role="alert">{error}</div> : null}
      {inFocusedSession ? (
        <Suspense fallback={<RouteLoading fullScreen />}><FocusSessionPage /></Suspense>
      ) : (
        <AppShell><Suspense fallback={<RouteLoading />}>{page}</Suspense></AppShell>
      )}
    </>
  );
}
