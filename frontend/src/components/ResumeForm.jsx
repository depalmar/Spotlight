import { useId, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2, Upload } from 'lucide-react';
import { api } from '../lib';
import { Button } from './ui';
import TagInput from './TagInput';
import ListEditor from './ListEditor';
import FieldHint from './FieldHint';
import { Group, TextField } from './settings/Fields';
import { friendlyErr, ICON_BTN_CLS, INPUT_CLS, SMALL_BTN_CLS } from './settings/settingsApi';
import {
  blankEducation, blankExperience, blankSkillGroup, initResumeState, moveItem, parseResumeJson,
  removeAt, replaceAt, resumeFromState, summarizeResume,
} from '../resumeForm';

const CONTACT_LABELS = { name: 'Full name', location: 'Location', email: 'Email', linkedin: 'LinkedIn', github: 'GitHub' };
const CONTACT_AUTOCOMPLETE = { name: 'name', location: 'address-level2', email: 'email', linkedin: 'url', github: 'url' };

// Upload a .docx; the backend converts it with the AI provider and stores it.
export function ResumeUpload({ onParsed }) {
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const onFile = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/\.docx$/i.test(file.name)) { setError('Choose a .docx file (Word document).'); return; }
    setBusy(true); setError('');
    const reader = new FileReader();
    reader.onerror = () => { setError('Could not read that file.'); setBusy(false); };
    reader.onload = async (ev) => {
      try {
        const base64 = String(ev.target.result).split(',')[1] || '';
        const res = await api('/api/settings/resume/docx', { method: 'POST', body: JSON.stringify({ base64_data: base64 }) });
        if (!res?.resume || typeof res.resume !== 'object') throw new Error('The backend did not return a parsed résumé.');
        onParsed(res.resume);
      } catch (err) {
        setError(`Upload failed: ${friendlyErr(err)}`);
      } finally {
        setBusy(false);
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div className="p-4 bg-surface-2 rounded-lg">
      {/* One strip: what it does on the left, the button on the right; stacks on small screens. */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-6">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-ink">Upload a Word résumé</p>
          <FieldHint className="mt-1">
            Spotlight reads the .docx with your AI provider and fills in the form below. This needs a connected AI provider and replaces the saved résumé.
          </FieldHint>
        </div>
        <input ref={inputRef} type="file" accept=".docx" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={onFile} />
        <Button type="button" variant="secondary" className="min-h-11 shrink-0 self-start sm:self-auto" loading={busy} onClick={() => inputRef.current?.click()}>
          {!busy && <Upload size={15} aria-hidden="true" />}
          {busy ? 'Reading your résumé…' : 'Choose .docx file'}
        </Button>
      </div>
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
      <span role="status" className="sr-only">{busy ? 'Reading your résumé' : ''}</span>
    </div>
  );
}

// "Read from your file" confirmation shown after an upload.
export function ResumeSummary({ resume }) {
  const s = summarizeResume(resume);
  const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
  return (
    <div role="status" className="p-3 rounded-lg border border-success-line bg-success-soft text-sm text-success">
      <p className="font-medium">Read from your file{s.name ? `: ${s.name}` : ''}</p>
      <p className="mt-0.5">
        {plural(s.roles, 'role')} with {plural(s.bullets, 'bullet')} · {plural(s.skills, 'skill')} · {plural(s.education, 'education entry', 'education entries')} · {plural(s.certifications, 'certification')}
      </p>
      <p className="mt-0.5 text-success">Check the details below and fix anything that was misread.</p>
    </div>
  );
}

function RowActions({ what, index, count, onMove, onRemove }) {
  return (
    <div className="flex items-center gap-1 shrink-0">
      <button type="button" className={ICON_BTN_CLS} disabled={index === 0} aria-label={`Move ${what} ${index + 1} up`} onClick={() => onMove(-1)}>
        <ArrowUp size={15} aria-hidden="true" />
      </button>
      <button type="button" className={ICON_BTN_CLS} disabled={index === count - 1} aria-label={`Move ${what} ${index + 1} down`} onClick={() => onMove(1)}>
        <ArrowDown size={15} aria-hidden="true" />
      </button>
      <button type="button" className={ICON_BTN_CLS} aria-label={`Remove ${what} ${index + 1}`} onClick={onRemove}>
        <Trash2 size={15} aria-hidden="true" />
      </button>
    </div>
  );
}

function FormSections({ form, setForm }) {
  const set = (key, value) => setForm({ ...form, [key]: value });
  const setRow = (key, i, patch) => set(key, replaceAt(form[key], i, { ...form[key][i], ...patch }));
  return (
    <div className="space-y-8">
      <Group legend="Contact">
        <div className="grid grid-cols-1 sm:grid-cols-2 min-[1600px]:grid-cols-3 gap-4">
          {Object.keys(CONTACT_LABELS).map((k) => (
            <TextField
              key={k}
              label={CONTACT_LABELS[k]}
              type={k === 'email' ? 'email' : 'text'}
              autoComplete={CONTACT_AUTOCOMPLETE[k]}
              value={form.contact[k] ?? ''}
              onChange={(e) => set('contact', { ...form.contact, [k]: e.target.value })}
            />
          ))}
        </div>
      </Group>

      <Group legend="Summary">
        <TextField
          as="textarea"
          rows={4}
          label="Professional summary"
          hint="Two or three sentences. Tailored résumés start from this."
          className="resize-y"
          value={form.summary}
          onChange={(e) => set('summary', e.target.value)}
        />
      </Group>

      <Group legend="Experience" hint="Most recent first. Tailoring reorders your bullets but never rewrites them.">
        {form.experience.length === 0 && <p className="text-sm text-ink-2 mb-3">No roles added yet.</p>}
        <ol className="divide-y divide-hairline -mt-5">
          {form.experience.map((role, i) => (
            <li key={i}>
              <fieldset className="py-5 min-w-0">
                <legend className="sr-only">Role {i + 1}{role.title ? `: ${role.title}` : ''}</legend>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="text-sm font-medium text-ink truncate" aria-hidden="true">
                    Role {i + 1}{role.title ? ` · ${role.title}` : ''}
                  </span>
                  <RowActions
                    what="role" index={i} count={form.experience.length}
                    onMove={(d) => set('experience', moveItem(form.experience, i, d))}
                    onRemove={() => set('experience', removeAt(form.experience, i))}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mb-4">
                  <TextField label="Company" value={role.company} onChange={(e) => setRow('experience', i, { company: e.target.value })} />
                  <TextField label="Title" value={role.title} onChange={(e) => setRow('experience', i, { title: e.target.value })} />
                  <TextField label="Dates" placeholder="Jan 2022 – Present" value={role.dates} onChange={(e) => setRow('experience', i, { dates: e.target.value })} containerClassName="sm:col-span-2" />
                </div>
                <ListEditor
                  legend="Bullets"
                  items={role.bullets}
                  onChange={(bullets) => setRow('experience', i, { bullets })}
                  itemLabel="Bullet"
                  addLabel="Add bullet"
                  emptyText="No bullets yet."
                  reorder
                  multiline
                />
              </fieldset>
            </li>
          ))}
        </ol>
        <button type="button" className={`${SMALL_BTN_CLS} mt-3`} onClick={() => set('experience', [...form.experience, blankExperience()])}>
          <Plus size={13} aria-hidden="true" /> Add role
        </button>
      </Group>

      <Group legend="Skills" hint="Grouped by category, e.g. languages, frameworks, tools.">
        {form.skills.length === 0 && <p className="text-sm text-ink-2 mb-3">No skill groups yet.</p>}
        <ol className="divide-y divide-hairline -mt-5">
          {form.skills.map((group, i) => (
            <li key={i}>
              <fieldset className="py-5 min-w-0 space-y-3">
                <legend className="sr-only">Skill group {i + 1}{group.category ? `: ${group.category}` : ''}</legend>
                <div className="flex items-end gap-2">
                  <TextField
                    label="Category"
                    placeholder="e.g. languages"
                    containerClassName="flex-1 min-w-0"
                    value={group.category}
                    onChange={(e) => setRow('skills', i, { category: e.target.value })}
                  />
                  <button type="button" className={`${ICON_BTN_CLS} mb-0.5`} aria-label={`Remove skill group ${i + 1}`} onClick={() => set('skills', removeAt(form.skills, i))}>
                    <Trash2 size={15} aria-hidden="true" />
                  </button>
                </div>
                <TagInput
                  label={`Skills${group.category ? ` in ${group.category}` : ''}`}
                  placeholder="Type a skill and press Enter"
                  values={group.items}
                  onChange={(items) => setRow('skills', i, { items })}
                />
              </fieldset>
            </li>
          ))}
        </ol>
        <button type="button" className={`${SMALL_BTN_CLS} mt-3`} onClick={() => set('skills', [...form.skills, blankSkillGroup()])}>
          <Plus size={13} aria-hidden="true" /> Add skill group
        </button>
      </Group>

      <Group legend="Education">
        {form.education.length === 0 && <p className="text-sm text-ink-2 mb-3">No education added yet.</p>}
        <ol className="divide-y divide-hairline -mt-5">
          {form.education.map((ed, i) => (
            <li key={i}>
              <fieldset className="py-5 min-w-0">
                <legend className="sr-only">Education {i + 1}{ed.degree ? `: ${ed.degree}` : ''}</legend>
                <div className="flex items-center justify-between gap-2 mb-3">
                  <span className="text-sm font-medium text-ink" aria-hidden="true">Education {i + 1}</span>
                  <RowActions
                    what="education entry" index={i} count={form.education.length}
                    onMove={(d) => set('education', moveItem(form.education, i, d))}
                    onRemove={() => set('education', removeAt(form.education, i))}
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <TextField label="Degree" value={ed.degree} onChange={(e) => setRow('education', i, { degree: e.target.value })} />
                  <TextField label="School" value={ed.school} onChange={(e) => setRow('education', i, { school: e.target.value })} />
                  <TextField label="Year" value={ed.year} onChange={(e) => setRow('education', i, { year: e.target.value })} />
                </div>
              </fieldset>
            </li>
          ))}
        </ol>
        <button type="button" className={`${SMALL_BTN_CLS} mt-3`} onClick={() => set('education', [...form.education, blankEducation()])}>
          <Plus size={13} aria-hidden="true" /> Add education
        </button>
      </Group>

      <Group legend="Certifications">
        <TagInput
          label="Certifications"
          placeholder="e.g. AWS Solutions Architect"
          values={form.certifications}
          onChange={(v) => set('certifications', v)}
        />
      </Group>
    </div>
  );
}

/**
 * Résumé editor: a form by default, with an advanced "Edit as JSON" toggle.
 * `state` is {base, form} from initResumeState(); keys the form does not know
 * stay in `base` and are written back untouched. Remount (change `key`) when
 * `state` is replaced from outside (upload, discard).
 */
export default function ResumeEditor({ state, onChange, onValidityChange }) {
  const id = useId();
  const [mode, setMode] = useState('form');
  const [jsonText, setJsonText] = useState('');
  const [jsonError, setJsonError] = useState('');

  const openJson = () => {
    setJsonText(JSON.stringify(resumeFromState(state), null, 2));
    setJsonError('');
    setMode('json');
  };
  const onJsonChange = (text) => {
    setJsonText(text);
    const parsed = parseResumeJson(text);
    if (parsed.error) {
      setJsonError(parsed.error);
      onValidityChange?.(false);
    } else {
      setJsonError('');
      onValidityChange?.(true);
      onChange(initResumeState(parsed.value));
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink-2">
          {mode === 'form' ? 'Edit your résumé section by section.' : 'Advanced: edit the raw résumé JSON.'}
        </p>
        <button
          type="button"
          className={SMALL_BTN_CLS}
          aria-pressed={mode === 'json'}
          disabled={mode === 'json' && !!jsonError}
          onClick={() => (mode === 'json' ? setMode('form') : openJson())}
        >
          {mode === 'json' ? 'Back to form' : 'Edit as JSON'}
        </button>
      </div>

      {mode === 'json' ? (
        <div>
          <label htmlFor={`${id}-json`} className="block text-sm font-medium text-ink-soft mb-1.5">Résumé JSON</label>
          <textarea
            id={`${id}-json`}
            spellCheck={false}
            aria-invalid={jsonError ? true : undefined}
            aria-describedby={`${id}-json-msg`}
            className={`${INPUT_CLS} font-mono text-xs min-h-[320px] resize-y ${jsonError ? '!border-danger' : ''}`}
            value={jsonText}
            onChange={(e) => onJsonChange(e.target.value)}
          />
          <div id={`${id}-json-msg`}>
            {jsonError ? (
              <p role="alert" className="text-sm text-danger mt-1.5">{jsonError} Fix it to save or to go back to the form.</p>
            ) : (
              <FieldHint className="mt-1.5">Valid JSON. Keys the form does not show are kept as they are.</FieldHint>
            )}
          </div>
        </div>
      ) : (
        <FormSections form={state.form} setForm={(form) => onChange({ ...state, form })} />
      )}
    </div>
  );
}
