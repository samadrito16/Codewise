import { useEffect } from 'react';

interface RouteSeoMeta {
  title: string;
  description: string;
  robots?: string;
}

const DEFAULT_SEO: RouteSeoMeta = {
  title: 'Codewise — Coding & Interview Workspace',
  description:
    'Coding practice, debugging, spaced repetition, and AI-assisted technical interview preparation workspace.',
  robots: 'index, follow',
};

const ROUTE_SEO: Array<{ match: (path: string) => boolean; meta: RouteSeoMeta }> = [
  {
    match: (p) => p === '/' || p === '/dashboard',
    meta: {
      title: 'Codewise — Coding & Interview Workspace',
      description:
        'Practice algorithms, debug real code, track mastery, and prepare for technical interviews in one fast workspace.',
    },
  },
  {
    match: (p) => p.startsWith('/problems') || p.startsWith('/workspace'),
    meta: {
      title: 'Problems — Codewise',
      description:
        'Solve curated coding problems across data structures, algorithms, and debugging with instant execution and AI hints.',
    },
  },
  {
    match: (p) => p.startsWith('/contests'),
    meta: {
      title: 'Contests — Codewise',
      description: 'Compete in timed coding contests and sharpen problem-solving speed under pressure.',
    },
  },
  {
    match: (p) => p.startsWith('/leaderboard'),
    meta: {
      title: 'Leaderboard — Codewise',
      description: 'See top problem solvers, contest rankings, and community streaks on Codewise.',
    },
  },
  {
    match: (p) => p.startsWith('/learning-paths'),
    meta: {
      title: 'Learning Paths — Codewise',
      description: 'Follow structured study tracks for algorithms, system design, and interview readiness.',
    },
  },
  {
    match: (p) => p.startsWith('/interview') || p.startsWith('/mock-interview') || p.startsWith('/quick-interview'),
    meta: {
      title: 'Interview Practice — Codewise',
      description: 'Run realistic mock technical interviews, live debriefs, and targeted coding rounds.',
    },
  },
  {
    match: (p) => p.startsWith('/review'),
    meta: {
      title: 'Spaced Repetition Review — Codewise',
      description: 'Retain key patterns and algorithms with adaptive spaced-repetition review sessions.',
    },
  },
  {
    match: (p) => p.startsWith('/mastery'),
    meta: {
      title: 'Mastery Studio — Codewise',
      description: 'Measure topic mastery and close gaps across core computer science fundamentals.',
    },
  },
  {
    match: (p) => p.startsWith('/projects'),
    meta: {
      title: 'Projects — Codewise',
      description: 'Build and debug multi-file engineering projects directly in the browser workspace.',
    },
  },
  {
    match: (p) => p.startsWith('/editor'),
    meta: {
      title: 'Code Editor — Codewise',
      description: 'Fast standalone browser code editor with multi-language execution and AI assistance.',
    },
  },
  {
    match: (p) => p.startsWith('/resume'),
    meta: {
      title: 'Resume Analyzer — Codewise',
      description: 'Analyze your engineering resume against target roles and surface actionable improvements.',
    },
  },
  {
    match: (p) => p.startsWith('/daily-challenges'),
    meta: {
      title: 'Daily Challenges — Codewise',
      description: 'Build consistency with daily coding challenges and streak tracking.',
    },
  },
  {
    match: (p) => p.startsWith('/privacy'),
    meta: {
      title: 'Privacy Policy | Codewise',
      description: 'Read the Codewise privacy policy and how user data is handled.',
    },
  },
  {
    match: (p) => p.startsWith('/terms'),
    meta: {
      title: 'Terms of Service | Codewise',
      description: 'Read the Codewise terms of service.',
    },
  },
  {
    match: (p) =>
      p.startsWith('/login') ||
      p.startsWith('/register') ||
      p.startsWith('/forgot-password') ||
      p.startsWith('/reset-password') ||
      p.startsWith('/verify-email') ||
      p.startsWith('/admin') ||
      p.startsWith('/settings') ||
      p.startsWith('/profile') ||
      p.startsWith('/sso-callback'),
    meta: {
      title: 'Account — Codewise',
      description: 'Manage your Codewise account and workspace preferences.',
      robots: 'noindex, nofollow',
    },
  },
];

function upsertMeta(attr: 'name' | 'property', key: string, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

/**
 * Keeps document title, description, canonical link, robots directive, and Open Graph tags
 * synchronized with the active SPA route.
 */
export function useDocumentSeo(pathname: string) {
  useEffect(() => {
    const matched = ROUTE_SEO.find((entry) => entry.match(pathname))?.meta ?? DEFAULT_SEO;
    const robots = matched.robots ?? DEFAULT_SEO.robots ?? 'index, follow';

    document.title = matched.title;
    upsertMeta('name', 'description', matched.description);
    upsertMeta('name', 'robots', robots);
    upsertMeta('property', 'og:title', matched.title);
    upsertMeta('property', 'og:description', matched.description);
    upsertMeta('name', 'twitter:title', matched.title);
    upsertMeta('name', 'twitter:description', matched.description);

    const canonicalUrl = `${window.location.origin}${pathname}`;
    upsertMeta('property', 'og:url', canonicalUrl);

    let canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = document.createElement('link');
      canonical.setAttribute('rel', 'canonical');
      document.head.appendChild(canonical);
    }
    canonical.setAttribute('href', canonicalUrl);
  }, [pathname]);
}
