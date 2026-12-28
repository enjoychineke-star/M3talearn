import { LEVEL_NAMES, LEVELS, type Level } from '../lib/types';

export function LevelPicker({ value, onChange, error }: { value: Level | null; onChange: (level: Level) => void; error?: string | undefined }) {
  return (
    <fieldset className="levels" aria-describedby={error ? 'level-error' : undefined}>
      <legend>Your class</legend>
      <div className="levels__grid">
        {LEVELS.map((level) => (
          <label key={level} className="level-pick">
            <input type="radio" name="level" value={level} checked={value === level} onChange={() => onChange(level)} />
            <span>{LEVEL_NAMES[level]}</span>
          </label>
        ))}
      </div>
      {error && <p className="levels__error" id="level-error">{error}</p>}
    </fieldset>
  );
}
