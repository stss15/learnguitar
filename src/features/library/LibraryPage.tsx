import { useMemo, useState, type KeyboardEvent, type RefObject } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  libraryStatusForSongProgress,
  SONG_PROGRESS_LABELS,
  SONG_PROGRESS_STEPS,
  songProgressFor,
  type LibraryItem,
  type LibraryItemType,
  type LibraryStatus,
  type SongProgress,
} from '../../domain';
import { SongProgressMeter } from '../../components';
import { useDialogFocus } from '../../hooks/useDialogFocus';
import { db, deleteLibraryItem, restoreLibraryItem } from '../../persistence/database';
import './library.css';

const statusLabels: Record<LibraryStatus, string> = {
  'want-to-learn': 'On my list',
  started: 'Just started',
  learning: 'Learning it',
  'can-play-slowly': 'Can play slowly',
  'can-play': 'Can play',
  comfortable: 'Mastered / comfortable',
};
const allStatuses = Object.keys(statusLabels) as LibraryStatus[];

type CatalogType = 'riff' | 'solo' | 'song';
type ProgressFilter = 'all' | 'up-next' | 'learning' | 'learned';

const catalogTabs: { type: CatalogType; label: string; note: string }[] = [
  { type: 'riff', label: 'Riffs & licks', note: 'Hooks, grooves and short ideas' },
  { type: 'solo', label: 'Solos', note: 'Lead parts worth owning' },
  { type: 'song', label: 'Full songs', note: 'Complete arrangements' },
];

const progressOptions: { value: ProgressFilter; label: string }[] = [
  { value: 'all', label: 'All progress' },
  { value: 'up-next', label: 'On my list' },
  { value: 'learning', label: 'Learning now' },
  { value: 'learned', label: 'Can play' },
];

const difficultyLabels: Record<LibraryItem['difficulty'], string> = {
  beginner: 'Grade 2–3',
  'late-beginner': 'Grade 3–4',
  'late-beginner-stretch': 'Grade 4 stretch',
};

interface AddDraft {
  title: string;
  artist: string;
  type: CatalogType;
  tutorialUrl: string;
}

function emptyAddDraft(type: CatalogType): AddDraft {
  return { title: '', artist: '', type, tutorialUrl: '' };
}

function catalogType(type: LibraryItemType): CatalogType {
  if (type === 'song') return 'song';
  if (type === 'solo') return 'solo';
  return 'riff';
}

function typeLabel(type: LibraryItemType): string {
  if (type === 'song') return 'Full song';
  if (type === 'solo') return 'Solo';
  return 'Riff / lick';
}

function effectiveStatus(item: LibraryItem): LibraryStatus {
  return item.type === 'song'
    ? libraryStatusForSongProgress(songProgressFor(item))
    : item.status;
}

function matchesProgress(item: LibraryItem, filter: ProgressFilter): boolean {
  const status = effectiveStatus(item);
  if (filter === 'all') return true;
  if (filter === 'up-next') return status === 'want-to-learn';
  if (filter === 'learning') return status === 'started' || status === 'learning' || status === 'can-play-slowly';
  return status === 'can-play' || status === 'comfortable';
}

function youtubeVideoId(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'youtu.be' || parsed.hostname.endsWith('.youtu.be')) {
      return parsed.pathname.split('/').filter(Boolean)[0] ?? '';
    }
    if (parsed.hostname === 'youtube.com' || parsed.hostname.endsWith('.youtube.com')) {
      return parsed.searchParams.get('v')
        ?? parsed.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1]
        ?? '';
    }
    return '';
  } catch {
    return '';
  }
}

function newLibraryItem(draft: AddDraft, sortOrder: number): LibraryItem {
  const id = `library-${crypto.randomUUID()}`;
  const arrangementScope = draft.type === 'song'
    ? 'Full song'
    : draft.type === 'solo'
      ? 'Complete solo'
      : 'Riff or lick';
  const sectionTitle = draft.type === 'song'
    ? 'Full play-through'
    : draft.type === 'solo'
      ? 'Complete solo'
      : 'Main riff';
  return {
    id,
    title: draft.title.trim(),
    artist: draft.artist.trim(),
    type: draft.type,
    difficulty: 'beginner',
    skills: [],
    summary: '',
    arrangementScope,
    tutorial: {
      provider: 'YouTube',
      creator: '',
      url: draft.tutorialUrl.trim(),
      videoId: youtubeVideoId(draft.tutorialUrl),
      verifiedAt: new Date().toISOString().slice(0, 10),
      verificationMethod: 'manual',
    },
    personalNotes: '',
    status: 'want-to-learn',
    songProgress: draft.type === 'song' ? 'on-my-list' : undefined,
    favourite: false,
    dateAdded: new Date().toISOString().slice(0, 10),
    totalMinutesPractised: 0,
    sections: [{
      id: `${id}-section-1`,
      title: sectionTitle,
      status: 'want-to-learn',
      notes: '',
      minutesPractised: 0,
    }],
    sortOrder,
    isSeeded: false,
  };
}

export function LibraryPage() {
  const items = useLiveQuery(() => db.libraryItems.orderBy('sortOrder').toArray(), [], []);
  const [activeType, setActiveType] = useState<CatalogType>('riff');
  const [progressFilter, setProgressFilter] = useState<ProgressFilter>('all');
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState('');
  const [editDraft, setEditDraft] = useState<LibraryItem>();
  const [showAdd, setShowAdd] = useState(false);
  const [addDraft, setAddDraft] = useState<AddDraft>(() => emptyAddDraft('riff'));
  const [deleted, setDeleted] = useState<LibraryItem>();
  const [notice, setNotice] = useState('');
  const addDialogRef = useDialogFocus<HTMLElement>(showAdd, () => setShowAdd(false));

  const tabCounts = useMemo(() => Object.fromEntries(catalogTabs.map(({ type }) => [
    type,
    items.filter((item) => catalogType(item.type) === type).length,
  ])) as Record<CatalogType, number>, [items]);

  const filteredItems = useMemo(() => {
    const normalizedQuery = query.trim().toLocaleLowerCase();
    return items.filter((item) => (
      catalogType(item.type) === activeType
      && matchesProgress(item, progressFilter)
      && (!normalizedQuery || [item.title, item.artist, item.arrangementScope, ...item.skills]
        .some((value) => value.toLocaleLowerCase().includes(normalizedQuery)))
    ));
  }, [activeType, items, progressFilter, query]);

  const beginAdd = () => {
    setAddDraft(emptyAddDraft(activeType));
    setShowAdd(true);
    setNotice('');
    setDeleted(undefined);
  };

  const saveAdd = async () => {
    if (!addDraft.title.trim() || !addDraft.artist.trim() || !youtubeVideoId(addDraft.tutorialUrl)) {
      setNotice('Add a title, artist and valid YouTube video link.');
      return;
    }
    const sortOrder = Math.max(-1, ...items.map((item) => item.sortOrder)) + 1;
    const item = newLibraryItem(addDraft, sortOrder);
    await db.libraryItems.put(item);
    setActiveType(catalogType(item.type));
    setShowAdd(false);
    setDeleted(undefined);
    setNotice(`${item.title} added`);
  };

  const beginEdit = (item: LibraryItem) => {
    setEditingId(item.id);
    setEditDraft(structuredClone(item));
    setNotice('');
    setDeleted(undefined);
  };

  const cancelEdit = () => {
    setEditingId('');
    setEditDraft(undefined);
  };

  const saveEdit = async () => {
    if (!editDraft) return;
    if (!editDraft.title.trim() || !editDraft.artist.trim() || !youtubeVideoId(editDraft.tutorial.url)) {
      setNotice('Keep a title, artist and valid YouTube video link before choosing Done.');
      return;
    }
    const tutorialChanged = editDraft.tutorial.url !== items.find((item) => item.id === editDraft.id)?.tutorial.url;
    const saved: LibraryItem = {
      ...editDraft,
      title: editDraft.title.trim(),
      artist: editDraft.artist.trim(),
      songProgress: editDraft.type === 'song' ? songProgressFor(editDraft) : undefined,
      tutorial: {
        ...editDraft.tutorial,
        provider: 'YouTube',
        url: editDraft.tutorial.url.trim(),
        videoId: youtubeVideoId(editDraft.tutorial.url),
        verifiedAt: tutorialChanged ? new Date().toISOString().slice(0, 10) : editDraft.tutorial.verifiedAt,
        verificationMethod: tutorialChanged ? 'manual' : editDraft.tutorial.verificationMethod,
      },
    };
    await db.libraryItems.put(saved);
    setActiveType(catalogType(saved.type));
    cancelEdit();
    setDeleted(undefined);
    setNotice(`${saved.title} updated`);
  };

  const updateProgress = async (item: LibraryItem, value: string) => {
    if (item.type === 'song') {
      const progress = value as SongProgress;
      await db.libraryItems.put({
        ...item,
        songProgress: progress,
        status: libraryStatusForSongProgress(progress),
      });
      return;
    }
    await db.libraryItems.put({ ...item, status: value as LibraryStatus });
  };

  const toggleFavourite = async (item: LibraryItem) => {
    await db.libraryItems.put({ ...item, favourite: !item.favourite });
  };

  const remove = async (item: LibraryItem) => {
    const removed = await deleteLibraryItem(item.id);
    if (!removed) return;
    setDeleted(removed);
    cancelEdit();
    setNotice(`${removed.title} removed`);
  };

  const undoDelete = async () => {
    if (!deleted) return;
    await restoreLibraryItem(deleted);
    setNotice(`${deleted.title} restored`);
    setDeleted(undefined);
  };

  const clearFilters = () => {
    setProgressFilter('all');
    setQuery('');
  };

  const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, type: CatalogType) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const currentIndex = catalogTabs.findIndex((tab) => tab.type === type);
    const direction = event.key === 'ArrowRight' ? 1 : -1;
    const next = catalogTabs[(currentIndex + direction + catalogTabs.length) % catalogTabs.length];
    setActiveType(next.type);
    document.getElementById(`library-tab-${next.type}`)?.focus();
  };

  const activeTab = catalogTabs.find((tab) => tab.type === activeType)!;
  const filtersActive = progressFilter !== 'all' || Boolean(query.trim());

  return (
    <div className="page library-page">
      <header className="page-heading library-heading">
        <div>
          <span className="eyebrow">Your music</span>
          <h1>Build a setlist you can play.</h1>
          <p>Pick a lane, keep the next step visible, and open a focused lesson when the guitar is in your hands.</p>
        </div>
        <button className="button compact" onClick={beginAdd} type="button">Add music <span aria-hidden="true">＋</span></button>
      </header>

      {notice ? (
        <div className="library-notice" role="status">
          <span>{notice}</span>
          {deleted ? <button onClick={() => void undoDelete()} type="button">Undo</button> : null}
          <button aria-label="Dismiss notification" onClick={() => { setNotice(''); setDeleted(undefined); }} type="button">×</button>
        </div>
      ) : null}

      <section className="library-workspace" aria-label="Music library">
        <div aria-label="Music type" className="library-tabs" role="tablist">
          {catalogTabs.map((tab) => (
            <button
              aria-controls="library-panel"
              aria-selected={activeType === tab.type}
              className={activeType === tab.type ? 'library-tab active' : 'library-tab'}
              id={`library-tab-${tab.type}`}
              key={tab.type}
              onClick={() => setActiveType(tab.type)}
              onKeyDown={(event) => handleTabKeyDown(event, tab.type)}
              role="tab"
              tabIndex={activeType === tab.type ? 0 : -1}
              type="button"
            >
              <span>{tab.label}</span>
              <small>{tab.note}</small>
              <strong aria-label={`${tabCounts[tab.type]} items`}>{tabCounts[tab.type]}</strong>
            </button>
          ))}
        </div>

        <div className="library-toolbar">
          <label className="library-search">
            <span className="sr-only">Search {activeTab.label}</span>
            <span aria-hidden="true" className="search-glyph">⌕</span>
            <input
              onChange={(event) => setQuery(event.target.value)}
              placeholder={`Search ${activeTab.label.toLocaleLowerCase()}…`}
              type="search"
              value={query}
            />
          </label>
          <label className="library-filter" htmlFor="library-progress-filter">
            <span>Progress</span>
            <select id="library-progress-filter" onChange={(event) => setProgressFilter(event.target.value as ProgressFilter)} value={progressFilter}>
              {progressOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </label>
          <div className="library-result-count" aria-live="polite">
            <strong>{filteredItems.length}</strong>
            <span>{filteredItems.length === 1 ? 'piece shown' : 'pieces shown'}</span>
          </div>
        </div>

        <div
          aria-labelledby={`library-tab-${activeType}`}
          className="library-panel"
          id="library-panel"
          role="tabpanel"
        >
          {/* eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- Keyboard entry point for the scrollable music grid. */}
          <div aria-label="Music library, scrollable" className="library-rows" role="region" tabIndex={0}>
            {filteredItems.length ? (
              <div className="library-grid">
                {filteredItems.map((item) => {
                  const editing = editingId === item.id && editDraft?.id === item.id;
                  const row = editing ? editDraft : item;
                  return (
                    <article className={`library-row library-card type-${catalogType(row.type)} ${editing ? 'is-editing' : ''}`} key={item.id}>
                      {editing ? (
                        <>
                          <div className="library-edit-heading">
                            <span className="eyebrow">Editing</span>
                            <strong>{item.title}</strong>
                          </div>
                          <div className="library-edit-grid">
                            <label className="field"><span>Title</span><input aria-label={`${item.title} title`} onChange={(event) => setEditDraft({ ...row, title: event.target.value })} value={row.title} /></label>
                            <label className="field"><span>Artist</span><input aria-label={`${item.title} artist`} onChange={(event) => setEditDraft({ ...row, artist: event.target.value })} value={row.artist} /></label>
                            <label className="field"><span>Type</span>
                              <select
                                aria-label={`${item.title} type`}
                                onChange={(event) => {
                                  const type = event.target.value as CatalogType;
                                  setEditDraft({
                                    ...row,
                                    type,
                                    songProgress: type === 'song' ? songProgressFor(row) : undefined,
                                  });
                                }}
                                value={catalogType(row.type)}
                              >
                                <option value="riff">Riff / lick</option>
                                <option value="solo">Solo</option>
                                <option value="song">Full song</option>
                              </select>
                            </label>
                            <label className="field"><span>Progress</span>
                              {row.type === 'song' ? (
                                <select
                                  aria-label={`${item.title} progress`}
                                  onChange={(event) => setEditDraft({ ...row, songProgress: event.target.value as SongProgress, status: libraryStatusForSongProgress(event.target.value as SongProgress) })}
                                  value={songProgressFor(row)}
                                >
                                  {SONG_PROGRESS_STEPS.map((progress) => <option key={progress} value={progress}>{SONG_PROGRESS_LABELS[progress]}</option>)}
                                </select>
                              ) : (
                                <select aria-label={`${item.title} progress`} onChange={(event) => setEditDraft({ ...row, status: event.target.value as LibraryStatus })} value={row.status}>
                                  {allStatuses.map((status) => <option key={status} value={status}>{statusLabels[status]}</option>)}
                                </select>
                              )}
                            </label>
                            <label className="field library-url-field"><span>YouTube URL</span><input aria-label={`${item.title} YouTube URL`} onChange={(event) => setEditDraft({ ...row, tutorial: { ...row.tutorial, url: event.target.value } })} type="url" value={row.tutorial.url} /></label>
                          </div>
                          <div className="edit-actions">
                            <button className="button compact" onClick={() => void saveEdit()} type="button">Done</button>
                            <button className="button secondary compact" onClick={cancelEdit} type="button">Cancel</button>
                            <button className="remove-row" onClick={() => void remove(item)} type="button">Remove from library</button>
                          </div>
                        </>
                      ) : (
                        <>
                          <header className="library-card-topline">
                            <span className="library-type-chip">{typeLabel(item.type)}</span>
                            <button
                              aria-label={item.favourite ? `Remove ${item.title} from favourites` : `Add ${item.title} to favourites`}
                              aria-pressed={item.favourite}
                              className="favourite-button"
                              onClick={() => void toggleFavourite(item)}
                              title={item.favourite ? 'Remove from favourites' : 'Add to favourites'}
                              type="button"
                            ><span aria-hidden="true">{item.favourite ? '★' : '☆'}</span></button>
                          </header>
                          <div className="library-card-copy">
                            <span>{item.artist}</span>
                            <h2>{item.title}</h2>
                            <p>{item.summary || `A personal ${typeLabel(item.type).toLocaleLowerCase()} in your practice list.`}</p>
                          </div>
                          <div className="library-card-meta">
                            <span>{difficultyLabels[item.difficulty]}</span>
                            <span>{item.arrangementScope}</span>
                          </div>
                          {item.skills.length ? <ul className="library-skill-list" aria-label="Skills">{item.skills.slice(0, 3).map((skill) => <li key={skill}>{skill}</li>)}</ul> : null}
                          <label className="library-progress-control">
                            <span>Progress</span>
                            {item.type === 'song' ? (
                              <>
                                <select aria-label={`${item.title} progress`} onChange={(event) => void updateProgress(item, event.target.value)} value={songProgressFor(item)}>
                                  {SONG_PROGRESS_STEPS.map((progress) => <option key={progress} value={progress}>{SONG_PROGRESS_LABELS[progress]}</option>)}
                                </select>
                                <SongProgressMeter compact progress={songProgressFor(item)} />
                              </>
                            ) : (
                              <select aria-label={`${item.title} progress`} onChange={(event) => void updateProgress(item, event.target.value)} value={item.status}>
                                {allStatuses.map((status) => <option key={status} value={status}>{statusLabels[status]}</option>)}
                              </select>
                            )}
                          </label>
                          <div className="library-card-actions">
                            <a className="button compact" href={item.tutorial.url} rel="noopener noreferrer" target="_blank">Open lesson <span aria-hidden="true">↗</span><span className="sr-only"> for {item.title}</span></a>
                            <button className="button tertiary compact" onClick={() => beginEdit(item)} type="button">Edit<span className="sr-only"> {item.title}</span></button>
                          </div>
                        </>
                      )}
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="library-empty-state">
                <span aria-hidden="true">♬</span>
                <h2>No {activeTab.label.toLocaleLowerCase()} match.</h2>
                <p>{filtersActive ? 'Clear the search or progress filter to bring the full list back.' : `Add the first piece to your ${activeTab.label.toLocaleLowerCase()} list.`}</p>
                {filtersActive
                  ? <button className="button secondary compact" onClick={clearFilters} type="button">Clear filters</button>
                  : <button className="button compact" onClick={beginAdd} type="button">Add music</button>}
              </div>
            )}
          </div>
        </div>
      </section>

      {showAdd ? (
        <AddLibraryDialog
          dialogRef={addDialogRef}
          draft={addDraft}
          onCancel={() => setShowAdd(false)}
          onChange={setAddDraft}
          onSave={() => void saveAdd()}
        />
      ) : null}
    </div>
  );
}

function AddLibraryDialog({
  dialogRef,
  draft,
  onChange,
  onCancel,
  onSave,
}: {
  dialogRef: RefObject<HTMLElement | null>;
  draft: AddDraft;
  onChange: (draft: AddDraft) => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  const valid = Boolean(draft.title.trim() && draft.artist.trim() && youtubeVideoId(draft.tutorialUrl));
  return (
    <div className="dialog-backdrop">
      <section aria-labelledby="add-library-title" aria-modal="true" className="dialog library-add-dialog" ref={dialogRef} role="dialog" tabIndex={-1}>
        <span className="eyebrow">New practice piece</span>
        <h2 id="add-library-title">Add music to your library</h2>
        <p>Four details now. You can shape the progress and notes as you learn it.</p>
        <form onSubmit={(event) => { event.preventDefault(); if (valid) onSave(); }}>
          <label className="field"><span>Title</span><input onChange={(event) => onChange({ ...draft, title: event.target.value })} required value={draft.title} /></label>
          <label className="field"><span>Artist</span><input onChange={(event) => onChange({ ...draft, artist: event.target.value })} required value={draft.artist} /></label>
          <label className="field"><span>Type</span><select onChange={(event) => onChange({ ...draft, type: event.target.value as CatalogType })} value={draft.type}><option value="riff">Riff / lick</option><option value="solo">Solo</option><option value="song">Full song</option></select></label>
          <label className="field"><span>YouTube lesson</span><input aria-invalid={Boolean(draft.tutorialUrl && !youtubeVideoId(draft.tutorialUrl))} onChange={(event) => onChange({ ...draft, tutorialUrl: event.target.value })} placeholder="https://www.youtube.com/watch?v=…" required type="url" value={draft.tutorialUrl} /></label>
          {draft.tutorialUrl && !youtubeVideoId(draft.tutorialUrl) ? <small className="field-error" role="alert">Use a full YouTube video link.</small> : null}
          <div className="button-row dialog-actions">
            <button className="button" disabled={!valid} type="submit">Add to library</button>
            <button className="button secondary" onClick={onCancel} type="button">Cancel</button>
          </div>
        </form>
      </section>
    </div>
  );
}
