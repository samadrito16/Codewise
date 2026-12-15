import { useMemo } from 'react';
import {
  Binary, Boxes, Code2, Compass, Database, Flame, GitBranch, GitFork,
  Hash, Layers, List, Network, Search, SlidersHorizontal,
  TreePine, Workflow,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { learningPaths, type LearningPath } from '../data/learningPaths';
import { useLearningPaths } from '../hooks/useDataServices';

const topicIcons: Record<string, typeof Code2> = {
  'array': List,
  'prefix sum': Hash,
  'hash table': Database,
  'counting': Hash,
  'two pointers': GitFork,
  'sliding window': SlidersHorizontal,
  'string': Code2,
  'stack': Layers,
  'queue': Layers,
  'binary search': Search,
  'divide and conquer': GitBranch,
  'linked list': Workflow,
  'tree': TreePine,
  'binary tree': Binary,
  'bfs': Network,
  'graph': Network,
  'greedy': Flame,
  'sorting': SlidersHorizontal,
  'intervals': SlidersHorizontal,
  'dynamic programming': Boxes,
  'memoization': Layers,
};

interface TopicItem {
  name: string;
  pathId: string;
  icon: typeof Code2;
}

function getTopics(paths: LearningPath[]): TopicItem[] {
  const seen = new Set<string>();
  return paths.flatMap((path) => path.topics.flatMap((topic) => {
    const key = topic.trim().toLowerCase();
    if (!key || seen.has(key)) return [];
    seen.add(key);
    return [{ name: topic.trim(), pathId: path.id, icon: topicIcons[key] ?? Compass }];
  }));
}

function TopicGroup({ topics, duplicate, published }: {
  topics: TopicItem[];
  duplicate: boolean;
  published: boolean;
}) {
  return (
    <div className="dash-ticker-group" aria-hidden={duplicate || undefined}>
      {[false, true].map((repeat) => (
        <div className="dash-ticker-run" key={String(repeat)} aria-hidden={repeat || undefined}>
          {topics.map(({ name, pathId, icon: Icon }) => (
            <Link
              key={name}
              to={published ? `/learning-paths/${encodeURIComponent(pathId)}` : '/learning-paths'}
              tabIndex={duplicate || repeat ? -1 : undefined}
              className="dash-ticker-pill"
            >
              <Icon size={14} strokeWidth={1.6} aria-hidden="true" />
              <span>{name}</span>
            </Link>
          ))}
        </div>
      ))}
    </div>
  );
}

export default function SlidingTopicsTicker() {
  const { data: paths, status } = useLearningPaths();
  const published = status === 'ready' && paths.length > 0;
  const topics = useMemo(() => getTopics(published ? paths : learningPaths), [paths, published]);
  const rows = [topics.filter((_, index) => index % 2 === 0), topics.filter((_, index) => index % 2 === 1)];

  return (
    <section className="dash-topics-ticker" aria-label="Learning topics">
      <div className="dash-ticker-rows">
        {rows.map((row, index) => row.length > 0 && (
          <div className="dash-ticker-viewport" key={index}>
            <div className={`dash-ticker-track ${index === 1 ? 'dash-ticker-reverse' : ''}`}>
              <TopicGroup topics={row} duplicate={false} published={published} />
              <TopicGroup topics={row} duplicate published={published} />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
