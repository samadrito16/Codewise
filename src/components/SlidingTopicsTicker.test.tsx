import { cleanup, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { learningPaths } from '../data/learningPaths';
import SlidingTopicsTicker from './SlidingTopicsTicker';

const resource = vi.hoisted(() => ({ data: [] as unknown[], status: 'loading' }));
vi.mock('../hooks/useDataServices', () => ({
  useLearningPaths: () => resource,
}));

afterEach(() => {
  cleanup();
  resource.data = [];
  resource.status = 'loading';
});

describe('SlidingTopicsTicker', () => {
  it('links published topics to their learning paths and removes repeated topics', () => {
    resource.status = 'ready';
    resource.data = [
      { ...learningPaths[0], id: 'first', topics: ['Array', 'Prefix Sum'] },
      { ...learningPaths[1], id: 'second', topics: ['array', 'Hash Table'] },
    ];
    render(<MemoryRouter><SlidingTopicsTicker /></MemoryRouter>);

    const ticker = within(screen.getByRole('region', { name: 'Learning topics' }));
    expect(ticker.getAllByRole('link')).toHaveLength(3);
    expect(ticker.getByRole('link', { name: 'Array' }).getAttribute('href')).toBe('/learning-paths/first');
    expect(ticker.getByRole('link', { name: 'Hash Table' }).getAttribute('href')).toBe('/learning-paths/second');
    expect(ticker.queryByRole('button')).toBeNull();
  });

  it('uses the local learning topics while published paths are unavailable', () => {
    render(<MemoryRouter><SlidingTopicsTicker /></MemoryRouter>);
    const ticker = within(screen.getByRole('region', { name: 'Learning topics' }));
    expect(ticker.getByRole('link', { name: 'Array' }).getAttribute('href')).toBe('/learning-paths');
  });
});
