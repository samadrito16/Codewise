import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import {
  Award,
  Building,
  CheckCircle2,
  Copy,
  Flame,
  GraduationCap,
  Linkedin,
  Lock,
  MapPin,
  ShieldCheck,
  Trophy,
  ArrowRight,
} from 'lucide-react';
import { fetchPublicProfile } from '../services/publicProfileService';
import { getLinkedInSharePostUrl } from '../lib/profileSharing';
import ProfileAvatar from '../components/ProfileAvatar';
import type { PublicProfileData } from '../types';

export default function PublicProfile() {
  const { identifier } = useParams<{ identifier: string }>();
  const [profile, setProfile] = useState<PublicProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!identifier) {
      setError('Profile handle or ID required');
      setLoading(false);
      return;
    }

    fetchPublicProfile(identifier)
      .then((data) => {
        setProfile(data);
        setLoading(false);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'User profile not found');
        setLoading(false);
      });
  }, [identifier]);

  const handleCopyLink = () => {
    navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleShareLinkedIn = () => {
    const url = getLinkedInSharePostUrl(window.location.href);
    window.open(url, '_blank', 'noopener,noreferrer,width=600,height=600');
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4" style={{ background: 'var(--ca-canvas)' }}>
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="h-10 w-10 animate-spin rounded-full border-2 border-amber-500 border-t-transparent" />
          <p className="text-sm font-semibold text-muted">Loading verified student profile...</p>
        </div>
      </div>
    );
  }

  if (error || !profile) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4" style={{ background: 'var(--ca-canvas)' }}>
        <div
          className="max-w-md w-full rounded-2xl border border-rose-500/30 p-8 text-center"
          style={{ background: 'var(--ca-surface)' }}
        >
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-rose-500/20 text-rose-500 border border-rose-500/30">
            <Trophy size={28} />
          </div>
          <h2 className="mt-4 text-xl font-semibold text-primary">Profile Not Found</h2>
          <p className="mt-2 text-xs text-muted leading-relaxed">
            The profile handle <code className="text-rose-500 font-mono">@{identifier}</code> was not found or is currently private.
          </p>
          <div className="mt-6 flex justify-center gap-3">
            <Link
              to="/problems"
              className="btn-primary apple-press inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-medium"
            >
              <span>Explore Problems</span>
              <ArrowRight size={14} />
            </Link>
          </div>
        </div>
      </div>
    );
  }

  // Handle private profile
  if (profile.isPrivate) {
    return (
      <div className="min-h-screen flex items-center justify-center p-4" style={{ background: 'var(--ca-canvas)' }}>
        <div
          className="max-w-md w-full rounded-2xl border p-8 text-center"
          style={{ background: 'var(--ca-surface)', borderColor: 'var(--ca-border)' }}
        >
          <div
            className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl text-muted border"
            style={{ background: 'var(--ca-surface-muted)', borderColor: 'var(--ca-border)' }}
          >
            <Lock size={26} />
          </div>
          <h2 className="mt-4 text-xl font-semibold text-primary">{profile.name}</h2>
          <p className="text-xs text-muted font-mono mt-0.5">@{profile.handle}</p>
          <p className="mt-3 text-xs text-muted leading-relaxed">
            This student has set their Codewise profile visibility to private.
          </p>
          <div className="mt-6">
            <Link
              to="/problems"
              className="btn-secondary apple-press inline-flex items-center gap-2 rounded-xl px-4 py-2 text-xs font-medium"
            >
              <span>Return to Practice</span>
            </Link>
          </div>
        </div>
      </div>
    );
  }

  const { stats } = profile;

  return (
    <div className="min-h-screen py-10 px-4 sm:px-6 lg:px-8 text-primary" style={{ background: 'var(--ca-canvas)' }}>
      <div className="mx-auto max-w-5xl space-y-8">
        {/* Profile Header Card */}
        <div
          className="relative overflow-hidden rounded-2xl border p-6 sm:p-8"
          style={{ background: 'var(--ca-surface)', borderColor: 'var(--ca-border)' }}
        >
          <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
            {/* Avatar & Core Bio */}
            <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5 text-center sm:text-left">
              <div className="relative">
                <ProfileAvatar
                  displayName={profile.name}
                  avatarMode={profile.avatarMode}
                  avatarColor={profile.avatarColor as any}
                  avatarImage={profile.avatarImage}
                  size="xl"
                />
                <span
                  className="absolute bottom-0 right-0 flex h-6 w-6 items-center justify-center rounded-full bg-amber-500 text-zinc-950 ring-2 ring-[var(--ca-surface)]"
                  title="Verified Codewise Student"
                >
                  <ShieldCheck size={14} className="stroke-[3]" />
                </span>
              </div>

              <div>
                <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                  <h1 className="text-2xl font-semibold text-primary tracking-tight sm:text-3xl">
                    {profile.name}
                  </h1>
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-medium text-amber-500 border border-amber-500/30">
                    <CheckCircle2 size={12} />
                    <span>Verified</span>
                  </span>
                </div>

                <p className="text-xs font-mono text-muted mt-0.5">@{profile.handle}</p>

                {profile.bio && (
                  <p className="mt-2.5 max-w-xl text-xs sm:text-sm text-secondary leading-relaxed">
                    {profile.bio}
                  </p>
                )}

                {/* University / Company / Location meta */}
                <div className="mt-3 flex flex-wrap items-center justify-center sm:justify-start gap-3 text-xs text-muted">
                  {profile.university && (
                    <span className="inline-flex items-center gap-1">
                      <GraduationCap size={13} className="text-amber-500" />
                      <span>{profile.university}</span>
                    </span>
                  )}
                  {profile.company && (
                    <span className="inline-flex items-center gap-1">
                      <Building size={13} style={{ color: 'var(--ca-accent-solid)' }} />
                      <span>{profile.company}</span>
                    </span>
                  )}
                  {profile.location && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin size={13} className="text-rose-500" />
                      <span>{profile.location}</span>
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Share & Connect Actions */}
            <div className="flex flex-wrap sm:flex-col items-center sm:items-end justify-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={handleShareLinkedIn}
                className="apple-press inline-flex items-center gap-2 rounded-xl bg-[#0A66C2] hover:bg-[#004182] px-4 py-2 text-xs font-medium text-white transition-colors"
                title="Share verified profile on LinkedIn"
              >
                <Linkedin size={14} className="fill-current" />
                <span>Share to LinkedIn</span>
              </button>

              <button
                type="button"
                onClick={handleCopyLink}
                className="btn-secondary apple-press inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-medium"
              >
                {copied ? <CheckCircle2 size={13} className="text-emerald-500" /> : <Copy size={13} />}
                <span>{copied ? 'Link Copied' : 'Copy Profile Link'}</span>
              </button>
            </div>
          </div>

          {/* Quick Stats Grid */}
          <div className="mt-8 grid grid-cols-2 sm:grid-cols-4 gap-3 border-t pt-6 text-center" style={{ borderColor: 'var(--ca-border)' }}>
            <div className="p-3 rounded-xl border" style={{ background: 'var(--ca-surface-muted)', borderColor: 'var(--ca-border)' }}>
              <p className="text-xs font-medium text-muted">Total solved</p>
              <p className="mt-1 text-2xl font-semibold text-amber-500 tabular-nums">{stats.solvedCount}</p>
            </div>
            <div className="p-3 rounded-xl border" style={{ background: 'var(--ca-surface-muted)', borderColor: 'var(--ca-border)' }}>
              <p className="text-xs font-medium text-muted">Easy / Med / Hard</p>
              <p className="mt-1 text-sm font-semibold text-primary tabular-nums">
                <span className="text-emerald-500">{stats.easySolved}</span> /{' '}
                <span className="text-amber-500">{stats.mediumSolved}</span> /{' '}
                <span className="text-rose-500">{stats.hardSolved}</span>
              </p>
            </div>
            <div className="p-3 rounded-xl border" style={{ background: 'var(--ca-surface-muted)', borderColor: 'var(--ca-border)' }}>
              <p className="text-xs font-medium text-muted">Mastery points</p>
              <p className="mt-1 text-2xl font-semibold text-primary tabular-nums">{stats.points}</p>
            </div>
            <div className="p-3 rounded-xl border" style={{ background: 'var(--ca-surface-muted)', borderColor: 'var(--ca-border)' }}>
              <p className="text-xs font-medium text-muted">Active streak</p>
              <p className="mt-1 flex items-center justify-center gap-1 text-2xl font-semibold text-orange-500 tabular-nums">
                <Flame size={20} className="fill-current" /> {stats.streak}d
              </p>
            </div>

          </div>
        </div>

        {/* Referral Banner */}
        <div
          className="overflow-hidden rounded-2xl border border-amber-500/25 p-8"
          style={{ background: 'var(--ca-surface)' }}
        >
          <div className="flex flex-col sm:flex-row items-center justify-between gap-6 text-center sm:text-left">
            <div>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 px-3 py-0.5 text-xs font-medium text-amber-500 border border-amber-500/30">
                <Award size={12} />
                <span>Codewise Algorithmic Training</span>
              </span>
              <h3 className="mt-2 text-xl font-semibold text-primary">
                Build stronger problem-solving skills
              </h3>
              <p className="mt-1 text-xs text-muted max-w-xl leading-relaxed">
                Join students and engineers sharpening their problem solving intuition with isolated code execution and step-by-step subgoals.
              </p>
            </div>

            <Link
              to="/register"
              className="btn-primary apple-press inline-flex shrink-0 items-center gap-2 rounded-xl px-5 py-3 text-xs font-medium"
            >
              <span>Start Free Today</span>
              <ArrowRight size={15} />
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
