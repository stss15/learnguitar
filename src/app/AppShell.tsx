import { useEffect, useRef, type PropsWithChildren } from 'react';
import { NavLink, useLocation, useNavigate } from './router';
import { AppMark } from '../components/AppMark';
import { formatTimer } from '../components/TimerDisplay';
import { useApp } from './AppProvider';

const navItems = [
  { to: '/today', label: 'Today', shortLabel: 'Today', icon: 'today', end: true },
  { to: '/practice/tuner', label: 'Tune', shortLabel: 'Tune', icon: 'tune', end: true },
  { to: '/learn', label: 'Learn', shortLabel: 'Learn', icon: 'learn', end: true },
  { to: '/practice', label: 'Practice', shortLabel: 'Play', icon: 'practice', end: true },
  { to: '/ear-training', label: 'Ear Training', shortLabel: 'Ear', icon: 'ear', end: true },
  { to: '/library', label: 'Music', shortLabel: 'Music', icon: 'music', end: true },
  { to: '/journal', label: 'Journal', shortLabel: 'Journal', icon: 'journal', end: true },
] as const;

type NavIconName = typeof navItems[number]['icon'] | 'settings';

function NavIcon({ name }: { name: NavIconName }) {
  const common = {
    fill: 'none',
    stroke: 'currentColor',
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    strokeWidth: 1.7,
  };
  return (
    <svg aria-hidden="true" className="nav-icon" viewBox="0 0 24 24">
      {name === 'today' ? <><circle {...common} cx="12" cy="12" r="4" /><path {...common} d="M12 2.8v2.1M12 19.1v2.1M2.8 12h2.1M19.1 12h2.1M5.5 5.5 7 7M17 17l1.5 1.5M18.5 5.5 17 7M7 17l-1.5 1.5" /></> : null}
      {name === 'tune' ? <><path {...common} d="M8 3v5.3a4 4 0 0 0 8 0V3M12 12.3V21" /><path {...common} d="M6 3h4M14 3h4M9 21h6" /></> : null}
      {name === 'learn' ? <><path {...common} d="M4 5.2c2.7-.7 5.2-.2 8 1.7v12c-2.8-1.9-5.3-2.4-8-1.7zM20 5.2c-2.7-.7-5.2-.2-8 1.7v12c2.8-1.9 5.3-2.4 8-1.7z" /></> : null}
      {name === 'practice' ? <><circle {...common} cx="12" cy="12" r="8.5" /><path {...common} d="m10 8.7 5.2 3.3-5.2 3.3z" /></> : null}
      {name === 'ear' ? <><path {...common} d="M15.8 16.3c-.8 2.4-2.3 4.1-4.5 4.1-2 0-3.3-1.3-3.3-3.2 0-2.7 3-3.2 3-6.6 0-1.6.9-2.7 2.4-2.7 1.4 0 2.4 1 2.4 2.4 0 1.1-.5 1.8-1.6 2.4" /><path {...common} d="M6.1 13.2a7 7 0 1 1 11.7 5.2" /></> : null}
      {name === 'music' ? <><path {...common} d="M9 18V6l9-2v12" /><circle {...common} cx="6.5" cy="18" r="2.5" /><circle {...common} cx="15.5" cy="16" r="2.5" /></> : null}
      {name === 'journal' ? <><path {...common} d="M5 4.5h12a2 2 0 0 1 2 2V20H7a2 2 0 0 1-2-2zM5 17.5c0-1.1.9-2 2-2h12M8.5 8h7M8.5 11h5" /></> : null}
      {name === 'settings' ? <><circle {...common} cx="12" cy="12" r="3" /><path {...common} d="M12 2.8v2M12 19.2v2M2.8 12h2M19.2 12h2M5.5 5.5l1.4 1.4M17.1 17.1l1.4 1.4M18.5 5.5l-1.4 1.4M6.9 17.1l-1.4 1.4" /></> : null}
    </svg>
  );
}

export function AppShell({ children }: PropsWithChildren) {
  const { activeSession, toast, clearToast } = useApp();
  const location = useLocation();
  const navigate = useNavigate();
  const activeSessionId = activeSession?.id;
  const activeSessionStatus = activeSession?.status;
  const previousSessionState = useRef<{ id?: string; status?: string }>({
    id: activeSessionId,
    status: activeSessionStatus,
  });

  useEffect(() => {
    const page = navItems.find((item) => location.pathname.startsWith(item.to))?.label
      ?? (location.pathname === '/settings' ? 'Settings' : 'Fretline');
    document.title = `${page} · Fretline`;
  }, [location.pathname]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(clearToast, 5000);
    return () => window.clearTimeout(timeout);
  }, [clearToast, toast]);

  useEffect(() => {
    const previous = previousSessionState.current;
    const wasInsideActivity = previous.id === activeSessionId && (previous.status === 'active' || previous.status === 'paused');
    const activityFinished = activeSessionStatus === 'planning' || activeSessionStatus === 'reflecting';
    if (activeSessionId && wasInsideActivity && activityFinished && !location.pathname.startsWith('/session/')) {
      navigate(`/session/${activeSessionId}`);
    }
    previousSessionState.current = { id: activeSessionId, status: activeSessionStatus };
  }, [activeSessionId, activeSessionStatus, location.pathname, navigate]);

  const currentBlock = activeSession?.completedBlocks[activeSession.activeBlockIndex];
  const remaining = activeSession ? activeSession.completedBlocks.reduce((total, block, index) => {
    if (block.phase === 'complete' || block.phase === 'skipped' || index < activeSession.activeBlockIndex) return total;
    return total + Math.max(0, block.plannedSeconds - block.completedSeconds);
  }, 0) : 0;
  const sessionStripTitle = activeSession?.status === 'active'
    ? 'Playing'
    : activeSession?.status === 'paused'
      ? 'Paused'
      : activeSession?.status === 'reflecting'
        ? 'Review session'
        : currentBlock?.phase === 'ready'
          ? 'Ready'
          : 'Choose next';
  const plannedTotal = activeSession?.completedBlocks.reduce((total, block) => total + block.plannedSeconds, 0) ?? 0;
  const sessionProgress = plannedTotal > 0
    ? Math.min(100, Math.max(0, ((plannedTotal - remaining) / plannedTotal) * 100))
    : 0;
  const stepLabel = activeSession
    ? `Step ${activeSession.activeBlockIndex + 1} of ${activeSession.completedBlocks.length}`
    : '';

  return (
    <div className={`app-layout${activeSession ? ' has-session-strip' : ''}`}>
      <button className="skip-link" onClick={() => document.getElementById('main-content')?.focus()} type="button">Skip to main content</button>
      <aside className="app-sidebar" aria-label="Primary">
        <NavLink className="brand" to="/today" aria-label="Fretline home">
          <AppMark size={38} />
          <span>Fretline</span>
        </NavLink>
        <nav className="main-nav">
          {navItems.map((item) => (
            <NavLink aria-label={item.label} className={({ isActive }) => isActive ? 'nav-link active' : 'nav-link'} end={item.end} key={item.to} to={item.to}>
              <NavIcon name={item.icon} />
              <span aria-hidden="true" className="nav-label"><span className="nav-full-label">{item.label}</span><span className="nav-short-label">{item.shortLabel}</span></span>
            </NavLink>
          ))}
        </nav>
        <NavLink aria-label="Settings" className={({ isActive }) => isActive ? 'nav-link settings-link active' : 'nav-link settings-link'} to="/settings">
          <NavIcon name="settings" />
          <span aria-hidden="true" className="nav-label"><span className="nav-full-label">Settings</span><span className="nav-short-label">Settings</span></span>
        </NavLink>
      </aside>
      <main className="app-main" id="main-content" tabIndex={-1}>
        {children}
      </main>
      {activeSession ? (
        <aside className="session-strip" aria-label="Guided practice session">
          <div aria-hidden="true" className="session-strip-progress">
            <span style={{ width: `${sessionProgress}%` }} />
          </div>
          <span className={`session-strip-dot ${activeSession.status}`} aria-hidden="true" />
          <div className="session-strip-text">
            <strong>{sessionStripTitle}</strong>
            <span>{currentBlock?.title ? `${currentBlock.title} · ${stepLabel}` : stepLabel}</span>
          </div>
          <span className="session-strip-time mono">
            {formatTimer(remaining)}
            <small>left</small>
          </span>
          <NavLink className="button compact" to={`/session/${activeSession.id}`}>Open session</NavLink>
        </aside>
      ) : null}
      {toast ? <div className="toast" role="status">{toast}</div> : null}
    </div>
  );
}
