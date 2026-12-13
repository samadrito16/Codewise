import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Activity,
  AlertCircle,
  Building,
  Check,
  CheckCircle2,
  Clock,
  Clock3,
  Code2,
  ExternalLink,
  EyeOff,
  Flame,
  Globe,
  GraduationCap,
  ImagePlus,
  Link2,
  Lock,
  Mail,
  MapPin,
  Pencil,
  RotateCcw,
  Save,
  Trash2,
  UserRound,
  X,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import ProfileAvatar from '../components/ProfileAvatar';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import ErrorAlert from '../components/ui/ErrorAlert';
import { useApp } from '../context/AppContext';
import { useAuth } from '../context/AuthContext';
import { useUi } from '../context/UiContext';
import {
  buildDifficultyStats,
  buildMilestoneAchievements,
  formatSolveTime,
} from '../lib/analytics';
import {
  AVATAR_COLOR_PRESETS,
  MAX_BIO_LENGTH,
  MAX_DISPLAY_NAME_LENGTH,
  compressAvatarFile,
  isSafeAvatarImageUrl,
} from '../lib/profileStorage';
import {
  formatActivityTime,
  formatDuration,
  getBestStreak,
  getCurrentStreak,
} from '../lib/progress';
import type { AvatarColorId, AvatarMode, ProfileVisibility } from '../types';

interface ProfileDraft {
  displayName: string;
  bio: string;
  avatarMode: AvatarMode;
  avatarColor: AvatarColorId;
  avatarImage: string;
  visibility: ProfileVisibility;
  pronouns: string;
  company: string;
  university: string;
  location: string;
  displayLocalTime: boolean;
  publicEmail: string;
  website: string;
  socialLinks: string[];
}

export default function Profile() {
  const { user } = useAuth();
  const {
    profile,
    updateProfile,
    resetProfile,
    privacySettings,
    problems,
    solvedIds,
    activityLog,
    submissions,
    dailyChallengeByDate,
    dailyCompletions,
  } = useApp();

  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [draft, setDraft] = useState<ProfileDraft>(() => ({
    displayName: profile.displayName,
    bio: profile.bio,
    avatarMode: profile.avatarMode,
    avatarColor: profile.avatarColor,
    avatarImage: profile.avatarImage,
    visibility: profile.visibility,
    pronouns: profile.pronouns ?? '',
    company: profile.company ?? '',
    university: profile.university ?? '',
    location: profile.location ?? '',
    displayLocalTime: profile.displayLocalTime ?? false,
    publicEmail: profile.publicEmail ?? '',
    website: profile.website ?? '',
    socialLinks: profile.socialLinks ?? [],
  }));
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [imageLoadError, setImageLoadError] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { announce } = useUi();

  useEffect(() => {
    setDraft({
      displayName: profile.displayName,
      bio: profile.bio,
      avatarMode: profile.avatarMode,
      avatarColor: profile.avatarColor,
      avatarImage: profile.avatarImage,
      visibility: profile.visibility,
      pronouns: profile.pronouns ?? '',
      company: profile.company ?? '',
      university: profile.university ?? '',
      location: profile.location ?? '',
      displayLocalTime: profile.displayLocalTime ?? false,
      publicEmail: profile.publicEmail ?? '',
      website: profile.website ?? '',
      socialLinks: profile.socialLinks ?? [],
    });
  }, [profile]);

  useEffect(() => {
    if (!isEditModalOpen) return undefined;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        handleDiscard();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isEditModalOpen, profile]);

  const currentStreak = useMemo(() => getCurrentStreak(activityLog), [activityLog]);
  const bestStreak = useMemo(() => getBestStreak(activityLog), [activityLog]);
  const practiceSeconds = useMemo(
    () => activityLog.reduce((total, event) => total + (event.durationSeconds ?? 0), 0),
    [activityLog],
  );
  const difficultyStats = useMemo(
    () => buildDifficultyStats(problems, solvedIds, activityLog, submissions),
    [problems, solvedIds, activityLog, submissions],
  );
  const achievements = useMemo(
    () => buildMilestoneAchievements({
      problems,
      solvedIds,
      activityLog,
      submissions,
      dailyCompletions,
      dailyChallengeByDate,
      currentStreak,
      bestStreak,
    }),
    [problems, solvedIds, activityLog, submissions, dailyCompletions, dailyChallengeByDate, currentStreak, bestStreak],
  );
  const unlockedAchievements = achievements.filter((item) => item.unlocked).length;
  const profileDisplayName = profile.displayName.trim() || 'Codewise Learner';

  const imageUrlTrimmed = draft.avatarImage.trim();
  const hasInvalidImageUrl = draft.avatarMode === 'image' && imageUrlTrimmed.length > 0 && !isSafeAvatarImageUrl(imageUrlTrimmed);

  function openEditModal() {
    setDraft({
      displayName: profile.displayName,
      bio: profile.bio,
      avatarMode: profile.avatarMode,
      avatarColor: profile.avatarColor,
      avatarImage: profile.avatarImage,
      visibility: profile.visibility,
      pronouns: profile.pronouns ?? '',
      company: profile.company ?? '',
      university: profile.university ?? '',
      location: profile.location ?? '',
      displayLocalTime: profile.displayLocalTime ?? false,
      publicEmail: profile.publicEmail ?? '',
      website: profile.website ?? '',
      socialLinks: profile.socialLinks ? [...profile.socialLinks] : [],
    });
    setFormError(null);
    setUploadError(null);
    setIsEditModalOpen(true);
  }

  function handleSave(event: FormEvent) {
    event.preventDefault();
    setFormError(null);
    setUploadError(null);

    const cleanedName = draft.displayName.trim();
    if (!cleanedName) {
      setFormError('Display name is required.');
      return;
    }
    if (draft.avatarMode === 'image' && imageUrlTrimmed && !isSafeAvatarImageUrl(imageUrlTrimmed)) {
      setFormError('Avatar image must be a valid http(s) URL or uploaded image file.');
      return;
    }

    const effectiveMode: AvatarMode = draft.avatarMode === 'image' && imageUrlTrimmed ? 'image' : 'initials';

    updateProfile({
      displayName: cleanedName.slice(0, MAX_DISPLAY_NAME_LENGTH),
      bio: draft.bio.trim().slice(0, MAX_BIO_LENGTH),
      avatarMode: effectiveMode,
      avatarColor: draft.avatarColor,
      avatarImage: effectiveMode === 'image' ? imageUrlTrimmed : '',
      visibility: draft.visibility,
      pronouns: draft.pronouns.trim().slice(0, 40),
      company: draft.company.trim().slice(0, 80),
      university: draft.university.trim().slice(0, 80),
      location: draft.location.trim().slice(0, 80),
      displayLocalTime: draft.displayLocalTime,
      publicEmail: draft.publicEmail.trim().slice(0, 100),
      website: draft.website.trim().slice(0, 120),
      socialLinks: draft.socialLinks.map((s) => s.trim()).filter(Boolean).slice(0, 4),
    });
    setSavedNotice('Profile saved locally in this browser.');
    announce('Profile saved locally');
    setIsEditModalOpen(false);
  }

  function handleDiscard() {
    setDraft({
      displayName: profile.displayName,
      bio: profile.bio,
      avatarMode: profile.avatarMode,
      avatarColor: profile.avatarColor,
      avatarImage: profile.avatarImage,
      visibility: profile.visibility,
      pronouns: profile.pronouns ?? '',
      company: profile.company ?? '',
      university: profile.university ?? '',
      location: profile.location ?? '',
      displayLocalTime: profile.displayLocalTime ?? false,
      publicEmail: profile.publicEmail ?? '',
      website: profile.website ?? '',
      socialLinks: profile.socialLinks ? [...profile.socialLinks] : [],
    });
    setFormError(null);
    setUploadError(null);
    setIsEditModalOpen(false);
  }

  function handleReset() {
    resetProfile();
    setConfirmResetOpen(false);
    setFormError(null);
    setUploadError(null);
    setSavedNotice('Profile reset to browser defaults.');
    announce('Profile reset to defaults');
  }

  async function handleFileUpload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploadError(null);
    setFormError(null);
    try {
      const dataUrl = await compressAvatarFile(file);
      setDraft((prev) => ({
        ...prev,
        avatarMode: 'image',
        avatarImage: dataUrl,
      }));
      setSavedNotice(null);
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Could not process image.');
    }
  }

  return (
    <div className="space-y-5">
      {savedNotice && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-3 text-xs font-medium text-emerald-700 dark:text-emerald-300" role="status">
          <div className="flex items-center gap-2"><CheckCircle2 size={16} strokeWidth={1.5} /> {savedNotice}</div>
          <button type="button" onClick={() => setSavedNotice(null)} aria-label="Dismiss alert" className="transition-colors hover:text-emerald-700 dark:hover:text-emerald-300"><X size={14} strokeWidth={1.5} /></button>
        </div>
      )}

      <section className="overflow-hidden rounded-2xl border p-5 shadow-sm sm:p-7" style={{ borderColor: 'var(--ca-border)', background: 'color-mix(in srgb, var(--ca-surface) 90%, var(--ca-accent-solid) 10%)' }}>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.35fr)_minmax(280px,0.85fr)] lg:items-center">
          <div className="flex min-w-0 items-start gap-4 sm:gap-6">
            <ProfileAvatar displayName={profileDisplayName} avatarMode={profile.avatarMode} avatarColor={profile.avatarColor} avatarImage={profile.avatarImage} size="xl" className="h-16 w-16 shrink-0 rounded-2xl sm:h-20 sm:w-20" />
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Developer profile</p>
                <button type="button" onClick={openEditModal} className="inline-flex items-center gap-1.5 text-xs font-semibold themed-link hover:underline"><Pencil size={13} /> Edit profile</button>
              </div>
              <h1 className="mt-1 truncate text-2xl font-bold tracking-tight text-primary sm:text-3xl">{profileDisplayName}</h1>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {user?.email && (user.email_verified ? (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300"><CheckCircle2 size={12} /> Verified</span>
                ) : (
                  <Link to="/verify-email" className="inline-flex items-center gap-1 rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-1 text-xs font-semibold text-amber-700 dark:text-amber-300"><Clock size={12} /> Verify email</Link>
                ))}
                {privacySettings.profileVisibility === 'private' && <span className="inline-flex items-center gap-1 rounded-full border border-orange-500/25 bg-orange-500/10 px-2.5 py-1 text-xs font-semibold text-orange-700 dark:text-orange-300"><Lock size={12} /> Private mode</span>}
              </div>
              <p className="mt-2 text-xs text-muted sm:text-sm">{user?.email ? `${user.email} · ${user.role === 'admin' ? 'Administrator' : 'Member'}` : 'Signed-in developer account'}</p>
            </div>
          </div>

          <div className="flex items-center justify-center gap-5 border-t pt-5 sm:gap-7 lg:justify-end lg:border-l lg:border-t-0 lg:pl-6 lg:pt-0" style={{ borderColor: 'var(--ca-border)' }}>
            <div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-full p-[9px] sm:h-28 sm:w-28" style={{ background: `conic-gradient(var(--ca-accent-solid) ${difficultyStats.overallPct}%, color-mix(in srgb, var(--ca-accent-solid) 12%, transparent) 0)` }} aria-label={`${difficultyStats.overallPct}% overall progress`}>
              <div className="flex h-full w-full items-center justify-center rounded-full text-xl font-bold tabular-nums text-primary" style={{ background: 'var(--ca-surface)' }}>{difficultyStats.overallPct}%</div>
            </div>
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted">Overall progress</p>
              <p className="mt-1 text-2xl font-bold tracking-tight text-primary tabular-nums sm:text-3xl">{difficultyStats.totalSolved}<span className="text-base font-medium text-muted"> /{difficultyStats.totalProblems}</span></p>
              <p className="mt-1 text-xs text-muted sm:text-sm">Local library problems</p>
            </div>
          </div>
        </div>

        <div className="my-5 border-t sm:my-6" style={{ borderColor: 'var(--ca-border)' }} />
        <div className="grid grid-cols-1 divide-y sm:grid-cols-3 sm:divide-x sm:divide-y-0" style={{ borderColor: 'var(--ca-border)' }}>
          <div className="flex items-center gap-3 py-3 sm:justify-center sm:py-1"><Flame size={19} strokeWidth={1.8} className="text-primary" /><div><p className="text-[11px] font-bold uppercase tracking-[0.1em] text-muted">Active streak</p><p className="mt-0.5 text-2xl font-bold text-primary tabular-nums">{currentStreak}d</p></div></div>
          <div className="flex items-center gap-3 py-3 sm:justify-center sm:py-1"><Clock3 size={19} strokeWidth={1.8} className="text-primary" /><div><p className="text-[11px] font-bold uppercase tracking-[0.1em] text-muted">Practice time</p><p className="mt-0.5 text-2xl font-bold text-primary tabular-nums">{formatDuration(practiceSeconds)}</p></div></div>
          <div className="flex items-center gap-3 py-3 sm:justify-center sm:py-1"><Activity size={19} strokeWidth={1.8} className="text-primary" /><div><p className="text-[11px] font-bold uppercase tracking-[0.1em] text-muted">Achievements</p><p className="mt-0.5 text-2xl font-bold text-primary tabular-nums">{unlockedAchievements}<span className="text-base font-medium text-muted"> /{achievements.length}</span></p></div></div>
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-[1.55fr_1fr]">
        <section aria-labelledby="profile-activity-title" className="min-w-0 rounded-2xl border p-5 sm:p-6" style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface)' }}>
          <h2 id="profile-activity-title" className="text-xl font-bold tracking-tight text-primary">Recent practice activity</h2>
          <p className="mt-1 text-xs text-muted sm:text-sm">Latest coding sessions and problem completion history</p>
          <div className="mt-5">
            {activityLog.length > 0 ? activityLog.slice(0, 2).map((event) => {
              const solved = event.type === 'solved';
              return <div key={event.id} className="flex min-w-0 items-center justify-between gap-3 border-b py-4 last:border-b-0" style={{ borderColor: 'var(--ca-border)' }}>
                <div className="flex min-w-0 items-center gap-3"><span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${solved ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' : 'bg-[var(--ca-surface-muted)] text-muted'}`}>{solved ? <CheckCircle2 size={16} /> : <Code2 size={16} />}</span><span className="truncate text-sm font-semibold text-primary">{event.title}</span><span className="hidden text-xs text-muted sm:inline">{solved ? 'Solved' : 'Practiced'}</span></div>
                <span className="shrink-0 text-xs text-muted tabular-nums">{event.durationSeconds ? `${formatSolveTime(event.durationSeconds)} · ` : ''}{formatActivityTime(event.timestamp)}</span>
              </div>;
            }) : <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted" style={{ borderColor: 'var(--ca-border)' }}>Your recent practice sessions will appear here.</div>}
          </div>
        </section>

        <section aria-labelledby="profile-difficulty-title" className="rounded-2xl border p-5 sm:p-6" style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface)' }}>
          <h2 id="profile-difficulty-title" className="text-xl font-bold tracking-tight text-primary">Difficulty progress</h2>
          <p className="mt-1 text-xs text-muted sm:text-sm">Progress tracking across algorithmic difficulty tiers</p>
          <div className="mt-5 space-y-5">{difficultyStats.items.map((tier) => {
            const color = { Easy: 'text-emerald-600 dark:text-emerald-400', Medium: 'text-amber-600 dark:text-amber-400', Hard: 'text-rose-600 dark:text-rose-400' }[tier.difficulty];
            const pct = tier.total ? Math.round((tier.solved / tier.total) * 100) : 0;
            return <div key={tier.difficulty}><div className="flex items-center justify-between text-sm font-semibold"><span className={color}>{tier.difficulty}</span><span className="text-muted tabular-nums">{tier.solved}/{tier.total}</span></div><div className="mt-2 h-1.5 overflow-hidden rounded-full" style={{ background: 'color-mix(in srgb, var(--ca-accent-solid) 14%, transparent)' }}><div className="h-full rounded-full transition-[width] duration-300" style={{ width: `${pct}%`, background: 'var(--ca-accent-solid)' }} /></div></div>;
          })}</div>
        </section>
      </div>
      {/* Profile Customization Window (Modal Dialog) */}
      {isEditModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 ca-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-profile-modal-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              handleDiscard();
            }
          }}
        >
          <div className="panel-card ca-modal-panel w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col rounded-2xl">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b p-5 sm:px-6" style={{ borderColor: 'var(--ca-border)' }}>
              <div className="flex items-center gap-3">
                <span className="settings-icon"><UserRound size={16} strokeWidth={1.5} /></span>
                <div>
                  <h3 id="edit-profile-modal-title" className="section-title text-base">Edit profile</h3>
                  <p className="mt-0.5 text-xs text-muted">Customize your avatar, display name, bio, and display preference</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleDiscard}
                className="rounded-lg p-1.5 text-muted hover:bg-[var(--ca-surface-muted)] hover:text-primary transition-colors"
                aria-label="Close modal"
              >
                <X size={16} strokeWidth={1.5} />
              </button>
            </div>

            {/* Modal Body (Scrollable Form) */}
            <form id="edit-profile-form" onSubmit={handleSave} className="overflow-y-auto p-5 sm:p-6 space-y-6">
              {/* Avatar Editor + Live Avatar Preview */}
              <div>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-primary">Avatar</p>
                  <div className="inline-flex rounded-xl border p-0.5" style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface-muted)' }}>
                    {([
                      ['initials', 'Initials badge'],
                      ['image', 'Custom photo'],
                    ] as const).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => {
                          setDraft((prev) => ({ ...prev, avatarMode: mode }));
                          setSavedNotice(null);
                        }}
                        className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${draft.avatarMode === mode ? 'bg-[var(--ca-accent-solid)] text-[var(--ca-accent-text)]' : 'text-muted hover:text-primary'}`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-col gap-4 rounded-xl border p-4 sm:flex-row sm:items-center" style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface-muted)' }}>
                  <ProfileAvatar
                    displayName={draft.displayName.trim() || 'Codewise Learner'}
                    avatarMode={draft.avatarMode}
                    avatarColor={draft.avatarColor}
                    avatarImage={draft.avatarImage}
                    size="lg"
                    onImageErrorChange={setImageLoadError}
                  />

                  {draft.avatarMode === 'initials' ? (
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-primary">Badge accent color</p>
                      <p className="mt-0.5 text-xs text-muted">Automatically uses your display name initials</p>
                      <div className="mt-2.5 flex flex-wrap gap-2">
                        {AVATAR_COLOR_PRESETS.map((preset) => {
                          const active = draft.avatarColor === preset.id;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => {
                                setDraft((prev) => ({ ...prev, avatarColor: preset.id as AvatarColorId }));
                                setSavedNotice(null);
                              }}
                              aria-label={`Select ${preset.label} avatar color`}
                              aria-pressed={active}
                              title={preset.label}
                              className={`flex h-7 w-7 items-center justify-center rounded-full text-white transition-opacity ${active ? 'ring-2 ring-offset-2 ring-[var(--ca-accent-solid)] dark:ring-offset-[var(--ca-surface)]' : 'opacity-80 hover:opacity-100'}`}
                              style={{ background: preset.gradient }}
                            >
                              {active && <Check size={13} strokeWidth={2} />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  ) : (
                    <div className="min-w-0 flex-1 space-y-2.5">
                      <label className="block">
                        <span className="text-xs font-medium text-muted">Image URL (https://) or upload a local photo</span>
                        <input
                          type="url"
                          value={draft.avatarImage.startsWith('data:image/') ? '' : draft.avatarImage}
                          onChange={(e) => {
                            setDraft((prev) => ({ ...prev, avatarImage: e.target.value }));
                            setUploadError(null);
                            setSavedNotice(null);
                          }}
                          placeholder={draft.avatarImage.startsWith('data:image/') ? 'Local photo uploaded (paste URL to replace)' : 'https://your-avatar-url.png'}
                          className="form-input mt-1 py-2 text-xs"
                        />
                      </label>
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/gif"
                          onChange={handleFileUpload}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="btn-secondary py-1.5 text-xs"
                        >
                          <ImagePlus size={13} /> Upload photo
                        </button>
                        {draft.avatarImage && (
                          <button
                            type="button"
                            onClick={() => {
                              setDraft((prev) => ({ ...prev, avatarImage: '', avatarMode: 'initials' }));
                              setUploadError(null);
                              setSavedNotice(null);
                            }}
                            className="btn-secondary py-1.5 text-xs text-rose-600 dark:text-rose-400"
                          >
                            <Trash2 size={13} /> Remove photo
                          </button>
                        )}
                      </div>
                      {hasInvalidImageUrl && (
                        <p className="flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-300">
                          <AlertCircle size={13} /> Enter a valid http(s) image URL.
                        </p>
                      )}
                      {!hasInvalidImageUrl && imageLoadError && draft.avatarImage && (
                        <p className="flex items-center gap-1.5 text-xs text-amber-600 dark:text-amber-300">
                          <AlertCircle size={13} /> That image URL could not be loaded. Showing initials fallback.
                        </p>
                      )}
                      {uploadError && (
                        <ErrorAlert
                          title="Photo upload failed"
                          message={uploadError}
                          onRetry={() => fileInputRef.current?.click()}
                          retryLabel="Choose another photo"
                          onDismiss={() => setUploadError(null)}
                        />
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Display Name */}
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label htmlFor="modal-profile-display-name" className="text-xs font-medium text-primary">
                    Display name
                  </label>
                  <span className="text-xs text-muted tabular-nums">
                    {draft.displayName.length} / {MAX_DISPLAY_NAME_LENGTH}
                  </span>
                </div>
                <input
                  id="modal-profile-display-name"
                  type="text"
                  maxLength={MAX_DISPLAY_NAME_LENGTH}
                  value={draft.displayName}
                  onChange={(e) => {
                    setDraft((prev) => ({ ...prev, displayName: e.target.value }));
                    setFormError(null);
                    setSavedNotice(null);
                  }}
                  placeholder="e.g. Adrita Biswas"
                  className="form-input"
                />
              </div>

              {/* Short Bio */}
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <label htmlFor="modal-profile-bio" className="text-xs font-medium text-primary">
                    Short bio
                  </label>
                  <span className="text-xs text-muted tabular-nums">
                    {draft.bio.length} / {MAX_BIO_LENGTH}
                  </span>
                </div>
                <textarea
                  id="modal-profile-bio"
                  rows={3}
                  maxLength={MAX_BIO_LENGTH}
                  value={draft.bio}
                  onChange={(e) => {
                    setDraft((prev) => ({ ...prev, bio: e.target.value }));
                    setSavedNotice(null);
                  }}
                  placeholder="Describe your coding journey, favorite topics, or interview prep goals."
                  className="form-input resize-none leading-6"
                />
                <p className="mt-1 text-xs text-muted">
                  You can @mention other users and organizations to link to them.
                </p>
              </div>

              {/* Pronouns */}
              <div>
                <label htmlFor="modal-profile-pronouns" className="text-xs font-medium text-primary">
                  Pronouns
                </label>
                <div className="mt-1.5 space-y-2">
                  <select
                    id="modal-profile-pronouns"
                    value={
                      !draft.pronouns
                        ? ''
                        : ['he/him', 'she/her', 'they/them', 'he/they', 'she/they'].includes(draft.pronouns)
                          ? draft.pronouns
                          : 'custom'
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === 'custom') {
                        setDraft((prev) => ({ ...prev, pronouns: 'custom' }));
                      } else {
                        setDraft((prev) => ({ ...prev, pronouns: val }));
                      }
                      setSavedNotice(null);
                    }}
                    className="form-input text-xs py-2"
                  >
                    <option value="">Don&apos;t specify</option>
                    <option value="he/him">he/him</option>
                    <option value="she/her">she/her</option>
                    <option value="they/them">they/them</option>
                    <option value="he/they">he/they</option>
                    <option value="she/they">she/they</option>
                    <option value="custom">Custom...</option>
                  </select>
                  {draft.pronouns !== '' &&
                    !['he/him', 'she/her', 'they/them', 'he/they', 'she/they'].includes(draft.pronouns) && (
                      <input
                        type="text"
                        value={draft.pronouns === 'custom' ? '' : draft.pronouns}
                        onChange={(e) => setDraft((prev) => ({ ...prev, pronouns: e.target.value }))}
                        placeholder="Enter your custom pronouns"
                        className="form-input text-xs py-1.5"
                      />
                    )}
                </div>
              </div>

              {/* Affiliation: Company AND University / College */}
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="modal-profile-company" className="text-xs font-medium text-primary flex items-center gap-1.5">
                    <Building size={14} className="text-muted" /> Company / Organization
                  </label>
                  <input
                    id="modal-profile-company"
                    type="text"
                    value={draft.company}
                    onChange={(e) => {
                      setDraft((prev) => ({ ...prev, company: e.target.value }));
                      setSavedNotice(null);
                    }}
                    placeholder="Company name"
                    className="form-input mt-1.5 text-xs py-2"
                  />
                </div>
                <div>
                  <label htmlFor="modal-profile-university" className="text-xs font-medium text-primary flex items-center gap-1.5">
                    <GraduationCap size={15} className="text-muted" /> University / College name
                  </label>
                  <input
                    id="modal-profile-university"
                    type="text"
                    value={draft.university}
                    onChange={(e) => {
                      setDraft((prev) => ({ ...prev, university: e.target.value }));
                      setSavedNotice(null);
                    }}
                    placeholder="College or university (if not with company)"
                    className="form-input mt-1.5 text-xs py-2"
                  />
                </div>
              </div>

              {/* Location & Local Time */}
              <div className="space-y-2">
                <label htmlFor="modal-profile-location" className="text-xs font-medium text-primary flex items-center gap-1.5">
                  <MapPin size={14} className="text-muted" /> Location
                </label>
                <input
                  id="modal-profile-location"
                  type="text"
                  value={draft.location}
                  onChange={(e) => {
                    setDraft((prev) => ({ ...prev, location: e.target.value }));
                    setSavedNotice(null);
                  }}
                  placeholder="e.g. Kolkata, India"
                  className="form-input text-xs py-2"
                />
                <label className="flex items-center gap-2 cursor-pointer pt-1 text-xs text-muted hover:text-primary">
                  <input
                    type="checkbox"
                    checked={draft.displayLocalTime}
                    onChange={(e) => {
                      setDraft((prev) => ({ ...prev, displayLocalTime: e.target.checked }));
                      setSavedNotice(null);
                    }}
                    className="rounded-sm border-[var(--ca-border)] accent-[var(--ca-accent-solid)]"
                  />
                  <Clock size={13} />
                  <span>Display current local time</span>
                </label>
              </div>

              {/* Public Email */}
              <div>
                <label htmlFor="modal-profile-email" className="text-xs font-medium text-primary flex items-center gap-1.5">
                  <Mail size={14} className="text-muted" /> Public email
                </label>
                <input
                  id="modal-profile-email"
                  type="email"
                  value={draft.publicEmail}
                  onChange={(e) => {
                    setDraft((prev) => ({ ...prev, publicEmail: e.target.value }));
                    setSavedNotice(null);
                  }}
                  placeholder="developer@example.com"
                  className="form-input mt-1.5 text-xs py-2"
                />
              </div>

              {/* Website */}
              <div>
                <label htmlFor="modal-profile-website" className="text-xs font-medium text-primary flex items-center gap-1.5">
                  <Link2 size={14} className="text-muted" /> Website
                </label>
                <input
                  id="modal-profile-website"
                  type="text"
                  value={draft.website}
                  onChange={(e) => {
                    setDraft((prev) => ({ ...prev, website: e.target.value }));
                    setSavedNotice(null);
                  }}
                  placeholder="Website"
                  className="form-input mt-1.5 text-xs py-2"
                />
              </div>

              {/* Social Accounts (up to 4) */}
              <div>
                <div className="mb-1.5">
                  <p className="text-xs font-medium text-primary flex items-center gap-1.5">
                    <Link2 size={14} className="text-muted" /> Social accounts
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    Add up to 4 links to your social profiles (e.g. GitHub, LinkedIn, Twitter/X).
                  </p>
                </div>
                <div className="space-y-2">
                  {[0, 1, 2, 3].map((idx) => (
                    <div key={idx} className="relative flex items-center">
                      <span className="absolute left-3 text-muted">
                        <Link2 size={13} />
                      </span>
                      <input
                        type="text"
                        value={draft.socialLinks[idx] ?? ''}
                        onChange={(e) => {
                          const updated = [...draft.socialLinks];
                          updated[idx] = e.target.value;
                          setDraft((prev) => ({ ...prev, socialLinks: updated }));
                          setSavedNotice(null);
                        }}
                        placeholder={`Link to social profile ${idx + 1}`}
                        className="form-input pl-9 text-xs py-2"
                      />
                    </div>
                  ))}
                </div>
              </div>

              {/* Display Preference */}
              <div>
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-xs font-medium text-primary">Display preference</p>
                </div>
                <div className="grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="Profile display preference">
                  {([
                    {
                      value: 'public' as ProfileVisibility,
                      title: 'Public display',
                      desc: 'Show bio, streaks, and activity on your profile.',
                      icon: Globe,
                    },
                    {
                      value: 'private' as ProfileVisibility,
                      title: 'Private display',
                      desc: 'Hide bio, streaks, and stats from visitor preview.',
                      icon: EyeOff,
                    },
                  ]).map((option) => {
                    const Icon = option.icon;
                    const active = draft.visibility === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => {
                          setDraft((prev) => ({ ...prev, visibility: option.value }));
                          setSavedNotice(null);
                        }}
                        className={`rounded-xl border p-4 text-left transition-colors ${active ? 'border-[var(--ca-accent-solid)] bg-[color-mix(in_srgb,var(--ca-accent-solid)_8%,var(--ca-surface))]' : 'hover:border-[var(--ca-text-muted)]'}`}
                        style={active ? undefined : { borderColor: 'var(--ca-border)', background: 'var(--ca-surface)' }}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-primary">
                            <Icon size={14} className={active ? 'themed-link' : 'text-muted'} />
                            {option.title}
                          </span>
                          {active && <Check size={14} className="themed-link" />}
                        </div>
                        <p className="mt-1.5 text-xs leading-4 text-muted">{option.desc}</p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {formError && (
                <ErrorAlert
                  title="Could not save profile"
                  message={formError}
                  onDismiss={() => setFormError(null)}
                />
              )}
            </form>

            {/* Modal Footer */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t p-4 sm:px-6" style={{ borderColor: 'var(--ca-border)', background: 'var(--ca-surface-muted)' }}>
              <button
                type="button"
                onClick={() => setConfirmResetOpen(true)}
                className="btn-secondary text-xs"
              >
                <RotateCcw size={13} /> Reset to defaults
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleDiscard}
                  className="btn-secondary text-xs"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  form="edit-profile-form"
                  className="btn-primary text-xs"
                >
                  <Save size={14} /> Save changes
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirmation Dialog for Reset */}
      <ConfirmDialog
        open={confirmResetOpen}
        tone="warning"
        title="Reset profile to defaults?"
        description="This clears your custom display name, short bio, avatar photo, and display preference saved in this browser."
        confirmLabel="Reset profile"
        cancelLabel="Cancel"
        onConfirm={handleReset}
        onCancel={() => setConfirmResetOpen(false)}
      />

    </div>
  );
}
