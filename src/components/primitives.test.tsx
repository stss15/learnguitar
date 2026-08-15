import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AudioLevelMeter,
  Fretboard,
  PracticeRail,
  SegmentedRoutineBar,
  TabStrip,
  TimerDisplay,
} from './index';

afterEach(cleanup);

describe('visual practice primitives', () => {
  it('keeps adjacent routine adjustments at 100 percent', () => {
    const onChange = vi.fn();
    render(
      <SegmentedRoutineBar
        onChange={onChange}
        segments={[
          { id: 'warmup', label: 'Warm-up', percentage: 15 },
          { id: 'technique', label: 'Technique', percentage: 30 },
          { id: 'songs', label: 'Songs', percentage: 55 },
        ]}
      />,
    );

    fireEvent.keyDown(screen.getAllByRole('slider')[0], { key: 'ArrowRight' });
    const next = onChange.mock.calls[0][0] as Array<{ percentage: number }>;

    expect(next.map((segment) => segment.percentage)).toEqual([16, 29, 55]);
    expect(next.reduce((sum, segment) => sum + segment.percentage, 0)).toBe(100);
  });

  it('supports five-percent keyboard adjustments with Shift', () => {
    const onChange = vi.fn();
    render(
      <SegmentedRoutineBar
        onChange={onChange}
        segments={[
          { id: 'ear', label: 'Ear training', percentage: 20 },
          { id: 'song', label: 'Song', percentage: 80 },
        ]}
      />,
    );

    fireEvent.keyDown(screen.getByRole('slider', { name: /Ear training and Song/i }), {
      key: 'ArrowRight',
      shiftKey: true,
    });
    expect(onChange.mock.calls[0][0].map((segment: { percentage: number }) => segment.percentage)).toEqual([
      25,
      75,
    ]);
  });

  it('describes fretboard orientation and keeps the current target out of the tab order', () => {
    const { container } = render(
      <Fretboard
        handedness="left"
        positions={[
          {
            fret: 5,
            id: 'a-root',
            interval: 'R',
            isRoot: true,
            note: 'A',
            state: 'current',
            stringIndex: 5,
          },
        ]}
        startFret={4}
        endFret={8}
      />,
    );

    expect(screen.getByRole('img', { name: /left-handed orientation/i })).toBeInTheDocument();
    expect(container.querySelectorAll('[tabindex]').length).toBe(0);
  });

  it('exposes the synchronized tab step as one concise description', () => {
    render(
      <TabStrip
        currentIndex={1}
        steps={[
          { fret: 5, id: 'one', note: 'A', stringIndex: 5 },
          { fret: 8, id: 'two', interval: 'b3', note: 'C', stringIndex: 5 },
        ]}
      />,
    );

    expect(screen.getByRole('img', { name: 'Exercise tablature' })).toHaveAccessibleDescription(
      /Step 2 of 2: C on string 6, fret 8, interval b3/i,
    );
  });

  it('gives the practice rail a textual summary of segments and events', () => {
    render(
      <PracticeRail
        events={[
          { ariaLabel: 'A was on time', id: 'event-1', position: 0.4, status: 'correct', stringIndex: 5 },
        ]}
        segments={[
          { id: 'learn', label: 'Technique', percentage: 60 },
          { id: 'song', label: 'Song', percentage: 40 },
        ]}
      />,
    );

    expect(screen.getByText(/Technique, 60 percent.*A was on time/i)).toBeInTheDocument();
  });

  it('uses meter and timer semantics without live-announcing every frame or second', () => {
    render(
      <>
        <AudioLevelMeter level={0.35} silenceThreshold={0.05} />
        <TimerDisplay label="Round remaining" seconds={62} />
      </>,
    );

    expect(screen.getByRole('meter', { name: 'Input level' })).toHaveAttribute('aria-valuenow', '35');
    expect(screen.getByRole('timer')).toHaveTextContent('01:02');
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });
});
