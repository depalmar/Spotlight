import { Monitor, Moon, Sun } from 'lucide-react';
import { THEME_CHOICES, useTheme } from '../theme';

const ICONS = { system: Monitor, dark: Moon, light: Sun };

// Accessible radio group: System / Dark / Light. `compact` is the smaller
// sidebar version (visually hidden legend, shorter segments).
export const ThemeSwitcher = ({ compact = false, className = '' }) => {
  const [choice, , setChoice] = useTheme();
  const name = compact ? 'theme-compact' : 'theme-full';
  return (
    <fieldset className={className}>
      <legend className={compact ? 'sr-only' : 'block text-sm font-medium text-ink-soft mb-1.5'}>Theme</legend>
      <div className={`${compact ? 'flex' : 'inline-flex'} p-0.5 rounded-lg bg-surface-2 border border-hairline`}>
        {THEME_CHOICES.map(({ value, label }) => {
          const Icon = ICONS[value];
          const checked = choice === value;
          return (
            <label
              key={value}
              className={`relative flex-1 inline-flex items-center justify-center gap-1.5 rounded-md text-xs font-medium cursor-pointer transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-focus ${
                compact ? 'h-8 px-1.5 min-w-0' : 'h-9 px-3'
              } ${checked ? 'bg-surface-3 text-ink shadow-[0_1px_2px_var(--shadow-color)]' : 'text-ink-2 hover:text-ink'}`}
            >
              <input
                type="radio"
                name={name}
                value={value}
                checked={checked}
                onChange={() => setChoice(value)}
                className="sr-only"
              />
              {/* The sidebar is narrow: words only there, so all three fit at 13px. */}
              {!compact && <Icon size={15} aria-hidden="true" />}
              <span>{label}</span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
};

export default ThemeSwitcher;
