import { ArrowRight } from 'lucide-react';
import { Link, useLocation } from 'react-router-dom';
import DashboardHero, { flagshipFeatures } from '../components/DashboardHero';
import DashboardAiWorkspacePreview from '../components/DashboardAiWorkspacePreview';
import DashboardStory from '../components/DashboardStory';
import DashboardTextReveal from '../components/DashboardTextReveal';
import SlidingTopicsTicker from '../components/SlidingTopicsTicker';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import './Dashboard.css';

function GuestDashboard() {
  const location = useLocation();

  return (
    <>
      <DashboardHero />
      <SlidingTopicsTicker />
      <DashboardStory />
      <section className="dash-cta" aria-labelledby="dashboard-cta-title">
        <DashboardTextReveal as="h2" id="dashboard-cta-title" text="Ready to start practicing?" />
        <div className="dash-actions">
          <Link className="dash-button dash-button-primary" to="/register" state={{ backgroundLocation: location }}>Create an account <ArrowRight size={17} aria-hidden="true" /></Link>
          <Link className="dash-button dash-button-secondary" to="/login" state={{ backgroundLocation: location }}>Sign in</Link>
        </div>
      </section>
    </>
  );
}

function SignedInDashboard({ name }: { name: string }) {
  const { solvedIds, submissions, problems, dailyCompletions, activityLog } = useApp();
  const recent = submissions.find(({ problemId }) => problems.some(({ id }) => id === problemId));
  const hasActivity = Boolean(solvedIds.length || submissions.length || activityLog.length || Object.keys(dailyCompletions).length);

  return (
    <>
      <section className="dash-hero dash-member-hero" aria-labelledby="dashboard-title">
        <div className="dash-hero-copy">
          <DashboardTextReveal as="p" className="dash-member-eyebrow" text="YOUR PRACTICE WORKSPACE" />
          <DashboardTextReveal as="h1" id="dashboard-title" text={`Welcome, ${name.trim().split(/\s+/)[0] || 'learner'}.`} />
          <DashboardTextReveal as="p" className="dash-intro" text={hasActivity ? 'Pick up a recent problem or work on a different interview skill.' : 'Start with a coding problem or follow a guided learning path.'} />
          <div className="dash-actions">
            <Link className="dash-button dash-button-primary" to={recent ? `/workspace/${recent.problemId}` : '/problems'}>
              {recent ? 'Continue practicing' : 'Browse coding problems'} <ArrowRight size={17} aria-hidden="true" />
            </Link>
            <Link className="dash-button dash-button-secondary" to={hasActivity ? '/progress' : '/learning-paths'}>
              {hasActivity ? 'Progress and recommendations' : 'Find a learning path'}
            </Link>
          </div>
          {solvedIds.length > 0 && <p className="dash-member-progress">{solvedIds.length} {solvedIds.length === 1 ? 'problem solved' : 'problems solved'}</p>}
        </div>
        <figure className="dash-story-stage dash-member-preview" aria-label="Sample integrated AI code editor and Live AI voice coach preview">
          <div className="dash-story-stage-head">
            <span className="dash-story-stage-label">AI Code Editor + Live AI Voice Coach</span>
            <small>Sample data</small>
          </div>
          <div className="dash-story-art">
            <DashboardAiWorkspacePreview />
          </div>
          <figcaption className="sr-only">Read-only sample: the editor shows a Two Sum solution and test results, while the Live AI Voice Coach asks why moving the left pointer is safe. No live AI or microphone is used.</figcaption>
        </figure>
      </section>
      <section className="dash-section" aria-labelledby="dashboard-tools-title">
        <DashboardTextReveal as="h2" id="dashboard-tools-title" text="Practice tools" />
        <ul className="dash-directory">
          {flagshipFeatures.map(({ title, action, route }) => (
            <li key={title}><Link to={route}>{action} <ArrowRight size={15} aria-hidden="true" /></Link></li>
          ))}
        </ul>
      </section>
      <DashboardStory />
    </>
  );
}

export default function Dashboard() {
  const { status, user } = useAuth();
  return (
    <div className="dashboard-page codewise-dashboard">
      {status === 'loading' ? (
        <DashboardLoadingState />
      ) : status === 'authenticated' && user ? (
        <SignedInDashboard name={user.name} />
      ) : (
        <GuestDashboard />
      )}
    </div>
  );
}

function DashboardLoadingState() {
  return (
    <section className="dash-loading" role="status" aria-label="Loading your dashboard" aria-busy="true">
      <span className="sr-only">Restoring your Codewise session and dashboard.</span>
      <div className="dash-loading-copy" aria-hidden="true">
        <span className="dash-loading-eyebrow" />
        <span className="dash-loading-title" />
        <span className="dash-loading-line dash-loading-line-long" />
        <span className="dash-loading-line dash-loading-line-short" />
        <div className="dash-loading-actions">
          <span />
          <span />
        </div>
      </div>
      <div className="dash-loading-preview" aria-hidden="true">
        <div className="dash-loading-preview-head"><span /><span /></div>
        <div className="dash-loading-code">
          <span /><span /><span /><span /><span /><span />
        </div>
      </div>
    </section>
  );
}

export function DifficultyBadge({ difficulty }: { difficulty: string }) {
  const cls =
    difficulty === 'Easy'
      ? 'difficulty-easy'
      : difficulty === 'Medium'
      ? 'difficulty-medium'
      : 'difficulty-hard';
  return <span className={`difficulty-badge ${cls}`}>{difficulty}</span>;
}
