import React from 'react';
import { INTERVIEWER_PERSONAS } from '../../lib/interview/personas';
import type { InterviewerPersonaId } from '../../types/interview';

const COMPACT_PERSONA_SUMMARIES: Record<InterviewerPersonaId, string> = {
  standard: 'Neutral and supportive',
  skeptical_staff_engineer: 'Challenges decisions and trade-offs',
  rushed_hiring_manager: 'Fast, impact-focused questions',
  poker_face: 'Calm, minimal reactions',
};

interface InterviewerPersonaSelectorProps {
  value: InterviewerPersonaId;
  onChange: (personaId: InterviewerPersonaId) => void;
  name?: string;
  compact?: boolean;
}

export default function InterviewerPersonaSelector({
  value,
  onChange,
  name = 'interviewerPersona',
  compact = false,
}: InterviewerPersonaSelectorProps) {
  return (
    <fieldset className={compact ? 'space-y-2' : 'space-y-3'}>
      <legend className="text-sm font-semibold text-primary">Interviewer style</legend>
      {!compact && <p className="text-xs text-muted">Choose a style for this session. Standard keeps the current neutral interviewer.</p>}
      <div className={`grid gap-2 sm:grid-cols-2 ${compact ? 'xl:grid-cols-4' : ''}`}>
        {INTERVIEWER_PERSONAS.map((persona) => (
          <label
            key={persona.id}
            className={`flex cursor-pointer items-start gap-2 rounded-xl border transition-colors ${compact ? 'px-2.5 py-2' : 'px-3 py-2.5'} ${value === persona.id ? 'border-[var(--ca-accent-solid)] bg-[var(--ca-surface-muted)]' : 'border-[var(--ca-border)] hover:border-[var(--ca-border-strong)]'}`}
          >
            <input
              type="radio"
              name={name}
              value={persona.id}
              checked={value === persona.id}
              onChange={() => onChange(persona.id)}
              className="mt-0.5"
            />
            <span className={compact ? 'min-w-0 flex-1' : ''}>
              <span className={`block text-xs font-semibold text-primary ${compact ? 'truncate' : ''}`}>{persona.label}</span>
              <span className={`block text-xs leading-relaxed text-muted ${compact ? 'truncate' : ''}`}>
                {compact ? COMPACT_PERSONA_SUMMARIES[persona.id] : persona.description}
              </span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
