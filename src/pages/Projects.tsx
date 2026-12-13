import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Clock, FolderGit2, Layers, Search } from 'lucide-react';
import { DSA_PROJECTS, type ProjectTier } from '../data/dsaProjects';
import { loadProjectsProgress } from '../lib/projectsProgress';
import HubHeader from '../components/ui/HubHeader';
import EmptyState from '../components/ui/EmptyState';

type TierFilter = 'all' | ProjectTier;

export default function Projects() {
  const [tierFilter, setTierFilter] = useState<TierFilter>('all');
  const [selectedTag, setSelectedTag] = useState<string>('All');
  const [searchQuery, setSearchQuery] = useState('');

  const progress = useMemo(() => loadProjectsProgress(), []);

  const allTags = useMemo(() => {
    const tagSet = new Set<string>();
    for (const project of DSA_PROJECTS) {
      for (const tag of project.tags) tagSet.add(tag);
    }
    return ['All', ...Array.from(tagSet).sort()];
  }, []);

  const beginnerCount = useMemo(
    () => DSA_PROJECTS.filter((p) => p.tier === 'beginner').length,
    [],
  );
  const intermediateCount = useMemo(
    () => DSA_PROJECTS.filter((p) => p.tier === 'intermediate').length,
    [],
  );

  const completedCount = progress.completedProjects.length;
  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return DSA_PROJECTS.filter((project) => {
      if (tierFilter !== 'all' && project.tier !== tierFilter) return false;
      if (selectedTag !== 'All' && !project.tags.includes(selectedTag)) return false;
      if (q) {
        const matchesTitle = project.title.toLowerCase().includes(q);
        const matchesFocus = project.coreFocus.toLowerCase().includes(q);
        const matchesSummary = project.summary.toLowerCase().includes(q);
        const matchesTag = project.tags.some((t) => t.toLowerCase().includes(q));
        if (!matchesTitle && !matchesFocus && !matchesSummary && !matchesTag) return false;
      }
      return true;
    });
  }, [tierFilter, selectedTag, searchQuery]);

  return (
    <div className="page-content mx-auto w-full max-w-[1440px] space-y-8">
      <HubHeader
        kicker="Hands-on DSA builds"
        title="DSA Projects"
        description="Build 33 practical data-structure and algorithm systems from scratch in Python, JavaScript, TypeScript, C++, or Java with live execution."
        actions={(
          <div className="flex flex-wrap sm:flex-nowrap items-center gap-3 text-xs font-mono tabular-nums">
            <div
              className="flex items-center gap-2.5 rounded-xl p-3 border"
              style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface)' }}
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--ca-surface-muted)] text-muted border border-[var(--ca-border)]">
                <FolderGit2 size={16} strokeWidth={1.5} />
              </div>
              <div>
                <div className="text-xs font-sans font-medium text-muted">Projects</div>
                <div className="text-sm font-medium text-primary">
                  {completedCount} / {DSA_PROJECTS.length}
                </div>
              </div>
            </div>

          </div>
        )}
      />

      {/* Filter & Search Bar */}
      <section className="space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div
            className="inline-flex flex-wrap gap-1 rounded-xl border p-1"
            role="tablist"
            aria-label="Project difficulty tier"
            style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface-muted)' }}
          >
            {(
              [
                ['all', `All Projects (${DSA_PROJECTS.length})`],
                ['beginner', `Beginner & Core (${beginnerCount})`],
                ['intermediate', `Intermediate & Advanced (${intermediateCount})`],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                role="tab"
                aria-selected={tierFilter === value}
                onClick={() => setTierFilter(value)}
                className={`apple-press rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  tierFilter === value
                    ? 'bg-[var(--ca-accent-solid)] text-[var(--ca-accent-text)] shadow-xs'
                    : 'text-muted hover:text-primary'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full lg:w-80">
            <Search
              size={14}
              strokeWidth={1.5}
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search projects or structures..."
              aria-label="Search DSA projects"
              className="form-input w-full pl-9 py-2 text-xs"
            />
          </div>
        </div>

        {/* Tag Pills */}
        <div className="flex flex-wrap items-center gap-1.5">
          {allTags.map((tag) => {
            const active = selectedTag === tag;
            return (
              <button
                key={tag}
                type="button"
                onClick={() => setSelectedTag(tag)}
                className={`apple-press rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                  active
                    ? 'border-[var(--ca-accent-solid)] text-primary'
                    : 'border-[var(--ca-border)] text-muted hover:text-primary hover:border-[var(--ca-border-strong)]'
                }`}
                style={{
                  background: active
                    ? 'color-mix(in srgb, var(--ca-accent-solid) 10%, var(--ca-surface))'
                    : 'var(--ca-surface)',
                }}
              >
                {tag}
              </button>
            );
          })}
        </div>
      </section>

      {/* Project Cards Grid */}
      {filteredProjects.length > 0 ? (
        <section className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filteredProjects.map((project) => {
            const isCompleted = progress.completedProjects.includes(project.slug);

            return (
              <article
                key={project.slug}
                className="overview-card-interactive rounded-2xl border p-5 flex flex-col justify-between gap-5"
                style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface)' }}
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-mono font-medium text-muted tabular-nums">
                      #{String(project.id).padStart(2, '0')}
                    </span>
                    <div className="flex items-center gap-2">
                      {isCompleted && (
                        <span className="inline-flex items-center gap-1 rounded-md bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                          <CheckCircle2 size={12} />
                          Done
                        </span>
                      )}
                      <span
                        className="rounded-md border px-2 py-0.5 text-xs font-medium"
                        style={{
                          borderColor: 'var(--ca-border)',
                          background: 'var(--ca-surface-muted)',
                          color: 'var(--ca-text-secondary)',
                        }}
                      >
                        {project.tier === 'beginner' ? 'Beginner & Core' : 'Intermediate & Advanced'}
                      </span>
                    </div>
                  </div>

                  <div>
                    <h2 className="text-base font-semibold tracking-tight text-primary">
                      {project.title}
                    </h2>
                    <p className="mt-1.5 text-xs leading-relaxed text-secondary">
                      {project.summary}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {project.tags.map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs text-muted"
                        style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface-muted)' }}
                      >
                        <Layers size={11} strokeWidth={1.5} />
                        {tag}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="space-y-3 pt-2 border-t" style={{ borderColor: 'var(--ca-border)' }}>
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1 text-xs text-muted tabular-nums">
                      <Clock size={12} strokeWidth={1.5} />
                      ~{project.estimatedMinutes}m
                    </span>
                    <Link
                      to={`/projects/${project.slug}`}
                      className="btn-primary apple-press inline-flex items-center gap-1.5 text-xs py-1.5 px-3"
                    >
                      <span>Open Project</span>
                      <ArrowRight size={13} />
                    </Link>
                  </div>
                </div>
              </article>
            );
          })}
        </section>
      ) : (
        <EmptyState
          icon={<FolderGit2 size={24} strokeWidth={1.5} />}
          title="No projects match your filters"
          description="Try clearing the search query or switching difficulty tier."
          action={(
            <button
              type="button"
              className="btn-secondary apple-press text-xs"
              onClick={() => {
                setTierFilter('all');
                setSelectedTag('All');
                setSearchQuery('');
              }}
            >
              Reset filters
            </button>
          )}
        />
      )}
    </div>
  );
}
