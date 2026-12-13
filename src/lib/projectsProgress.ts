import type { ProjectLanguage } from '../data/dsaProjects';
import { readStorage, writeStorage } from './storage';

const PROJECTS_STORAGE_KEY = 'codewise-projects-progress-v1';

export interface ProjectsProgressStore {
  completedProjects: string[];
  codeDrafts: Record<string, Partial<Record<ProjectLanguage, string>>>;
  selectedLanguages: Record<string, ProjectLanguage>;
}

const DEFAULT_STORE: ProjectsProgressStore = {
  completedProjects: [],
  codeDrafts: {},
  selectedLanguages: {},
};

export function loadProjectsProgress(): ProjectsProgressStore {
  const stored = readStorage<ProjectsProgressStore | null>(PROJECTS_STORAGE_KEY, null);
  if (!stored || typeof stored !== 'object') return { ...DEFAULT_STORE };
  return {
    completedProjects: Array.isArray(stored.completedProjects) ? stored.completedProjects : [],
    codeDrafts: stored.codeDrafts ?? {},
    selectedLanguages: stored.selectedLanguages ?? {},
  };
}

export function saveProjectsProgress(store: ProjectsProgressStore): void {
  writeStorage(PROJECTS_STORAGE_KEY, store);
}

export function toggleProjectCompleted(slug: string): ProjectsProgressStore {
  const store = loadProjectsProgress();
  const current = new Set(store.completedProjects);
  if (current.has(slug)) {
    current.delete(slug);
  } else {
    current.add(slug);
  }
  const next: ProjectsProgressStore = {
    ...store,
    completedProjects: [...current],
  };
  saveProjectsProgress(next);
  return next;
}

export function saveProjectLanguage(slug: string, language: ProjectLanguage): ProjectsProgressStore {
  const store = loadProjectsProgress();
  const next: ProjectsProgressStore = {
    ...store,
    selectedLanguages: {
      ...store.selectedLanguages,
      [slug]: language,
    },
  };
  saveProjectsProgress(next);
  return next;
}

export function saveProjectCodeDraft(
  slug: string,
  language: ProjectLanguage,
  code: string,
): ProjectsProgressStore {
  const store = loadProjectsProgress();
  const next: ProjectsProgressStore = {
    ...store,
    codeDrafts: {
      ...store.codeDrafts,
      [slug]: {
        ...(store.codeDrafts[slug] ?? {}),
        [language]: code,
      },
    },
  };
  saveProjectsProgress(next);
  return next;
}
