// Pure helpers behind the résumé form, the tag inputs and the setup wizard.
// No React and no fetch in here so everything is unit-testable.
//
// Résumé shape (see master_resume.example.json):
//   contact {name, location, email, linkedin, github}, summary,
//   experience [{title, company, dates, bullets[]}],
//   education [{degree, school, year}], certifications [], skills {category: []}
// Any key the form does not know about is carried through untouched.

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v) => (v == null ? '' : String(v));
const strList = (v) => (Array.isArray(v) ? v.filter((x) => x != null && !isObj(x)).map(String) : []);

export const CONTACT_FIELDS = ['name', 'location', 'email', 'linkedin', 'github'];
const EXPERIENCE_FIELDS = ['title', 'company', 'dates', 'bullets'];
const EDUCATION_FIELDS = ['degree', 'school', 'year'];

const without = (obj, keys) => Object.fromEntries(Object.entries(obj).filter(([k]) => !keys.includes(k)));

// ---- tags ------------------------------------------------------------------

/** Split typed or pasted text ("a, b\nc") into trimmed, non-empty tags. */
export function parseTags(text) {
  return str(text).split(/[,\n;]+/).map((s) => s.trim()).filter(Boolean);
}

/** Append tags parsed from `text`, skipping case-insensitive duplicates. */
export function addTags(list, text) {
  const out = [...(list || [])];
  const seen = new Set(out.map((s) => String(s).toLowerCase()));
  for (const tag of parseTags(text)) {
    if (!seen.has(tag.toLowerCase())) {
      seen.add(tag.toLowerCase());
      out.push(tag);
    }
  }
  return out;
}

// ---- list editing ----------------------------------------------------------

/** Return a copy of `list` with item `index` moved by `delta` (-1 up, +1 down). */
export function moveItem(list, index, delta) {
  const target = index + delta;
  if (!Array.isArray(list) || index < 0 || index >= list.length || target < 0 || target >= list.length) return list;
  const out = [...list];
  const [item] = out.splice(index, 1);
  out.splice(target, 0, item);
  return out;
}

export const removeAt = (list, index) => list.filter((_, i) => i !== index);
export const replaceAt = (list, index, value) => list.map((v, i) => (i === index ? value : v));

// ---- résumé JSON <-> form --------------------------------------------------

export const blankExperience = () => ({ title: '', company: '', dates: '', bullets: [''], extra: {} });
export const blankEducation = () => ({ degree: '', school: '', year: '', extra: {} });
export const blankSkillGroup = () => ({ category: '', items: [] });

/** Résumé JSON -> editable form model. Never throws on odd input. */
export function resumeToForm(resume) {
  const r = isObj(resume) ? resume : {};
  const contact = isObj(r.contact) ? r.contact : {};
  const skillsAreList = Array.isArray(r.skills);
  let skills = [];
  if (skillsAreList) {
    skills = r.skills.length ? [{ category: '', items: strList(r.skills) }] : [];
  } else if (isObj(r.skills)) {
    skills = Object.entries(r.skills).map(([category, items]) => ({
      category,
      items: Array.isArray(items) ? strList(items) : parseTags(items),
    }));
  }
  return {
    contact: Object.fromEntries(CONTACT_FIELDS.map((k) => [k, str(contact[k])])),
    summary: str(r.summary),
    experience: (Array.isArray(r.experience) ? r.experience : []).filter(isObj).map((e) => ({
      title: str(e.title),
      company: str(e.company),
      dates: str(e.dates),
      bullets: strList(e.bullets),
      extra: without(e, EXPERIENCE_FIELDS),
    })),
    education: (Array.isArray(r.education) ? r.education : []).filter(isObj).map((e) => ({
      degree: str(e.degree),
      school: str(e.school),
      year: str(e.year),
      extra: without(e, EDUCATION_FIELDS),
    })),
    certifications: strList(r.certifications),
    skills,
    skillsAreList,
  };
}

const clean = (list) => (list || []).map((s) => str(s).trim()).filter(Boolean);

/**
 * Form model -> résumé JSON, layered over `original` so unknown keys survive
 * (top level, inside `contact`, and on each experience / education entry).
 * Blank bullets, tags and wholly-empty rows are dropped. A section that was
 * absent from `original` and is still empty stays absent.
 */
export function formToResume(form, original) {
  const base = isObj(original) ? original : {};
  const out = { ...base };
  const set = (key, value, isEmpty) => {
    if (isEmpty && !(key in base)) delete out[key];
    else out[key] = value;
  };

  const baseContact = isObj(base.contact) ? base.contact : {};
  const contact = { ...baseContact };
  for (const k of CONTACT_FIELDS) {
    const v = str(form.contact?.[k]).trim();
    if (v || k in baseContact) contact[k] = v;
  }
  set('contact', contact, Object.keys(contact).length === 0);

  const summary = str(form.summary).trim();
  set('summary', summary, !summary);

  const experience = (form.experience || [])
    .map((e) => ({
      ...(e.extra || {}),
      title: str(e.title).trim(),
      company: str(e.company).trim(),
      dates: str(e.dates).trim(),
      bullets: clean(e.bullets),
    }))
    .filter((e) => e.title || e.company || e.dates || e.bullets.length || Object.keys(e).length > EXPERIENCE_FIELDS.length);
  set('experience', experience, experience.length === 0);

  const education = (form.education || [])
    .map((e) => ({
      ...(e.extra || {}),
      degree: str(e.degree).trim(),
      school: str(e.school).trim(),
      year: str(e.year).trim(),
    }))
    .filter((e) => e.degree || e.school || e.year || Object.keys(e).length > EDUCATION_FIELDS.length);
  set('education', education, education.length === 0);

  const certifications = clean(form.certifications);
  set('certifications', certifications, certifications.length === 0);

  const groups = (form.skills || []).map((g) => ({ category: str(g.category).trim(), items: clean(g.items) }));
  if (form.skillsAreList && groups.every((g) => !g.category)) {
    const flat = groups.flatMap((g) => g.items);
    set('skills', flat, flat.length === 0);
  } else {
    const skills = {};
    for (const g of groups) {
      if (!g.category && !g.items.length) continue;
      const key = g.category || 'other';
      skills[key] = [...(skills[key] || []), ...g.items];
    }
    set('skills', skills, Object.keys(skills).length === 0);
  }
  return out;
}

/** Editor state: the last parsed JSON (`base`) plus the form model on top of it. */
export const initResumeState = (resume) => {
  const base = isObj(resume) ? resume : {};
  return { base, form: resumeToForm(base) };
};
export const resumeFromState = (state) => formToResume(state.form, state.base);

/** Parse the "Edit as JSON" text. Returns {value} or {error}. */
export function parseResumeJson(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch (e) {
    return { error: `Not valid JSON: ${e.message}` };
  }
  if (!isObj(value)) return { error: 'The résumé must be a JSON object, e.g. { "contact": { ... } }.' };
  return { value };
}

/** Short counts shown after a .docx upload so the user can confirm the parse. */
export function summarizeResume(resume) {
  const f = resumeToForm(resume);
  return {
    name: f.contact.name,
    roles: f.experience.length,
    bullets: f.experience.reduce((n, e) => n + e.bullets.length, 0),
    skills: f.skills.reduce((n, g) => n + g.items.length, 0),
    education: f.education.length,
    certifications: f.certifications.length,
  };
}

// ---- setup progress --------------------------------------------------------

export const ONBOARDING_FLAGS = ['profile_customized', 'resume_customized', 'ai_connected', 'search_configured', 'has_jobs'];

// The first unfinished setup step, in the order that matters for scoring:
// { flag, text, provisional }. `provisional` means Fit is still measured
// against the example profile or résumé. null when nothing is missing.
const SETUP_STEPS_TEXT = [
  { flag: 'ai_connected', text: 'Connect an AI provider so jobs can be scored.', provisional: false },
  { flag: 'resume_customized', text: 'Add your résumé so jobs are scored against you.', provisional: true },
  { flag: 'profile_customized', text: 'Add your skills and target titles so Fit reflects what you want.', provisional: true },
  { flag: 'search_configured', text: 'Set up job search so Spotlight can find new jobs for you.', provisional: false },
  { flag: 'has_jobs', text: 'Add your first job to see it scored.', provisional: false },
];
export function nextSetupStep(status) {
  if (!status) return null;
  return SETUP_STEPS_TEXT.find((s) => !status[s.flag]) || null;
}
/** True while scores are measured against the example profile or résumé. */
export const scoresProvisional = (status) => Boolean(status) && (!status.resume_customized || !status.profile_customized);

/** How many of the five setup steps the backend reports as done. */
export const onboardingDoneCount = (status) => ONBOARDING_FLAGS.filter((k) => status?.[k]).length;

/** "about $0.12" / "less than $0.01"; null when there is no usable figure. */
export function formatCost(usd) {
  const n = Number(usd);
  if (usd == null || !Number.isFinite(n) || n < 0) return null;
  if (n === 0) return 'no cost';
  if (n < 0.01) return 'less than $0.01';
  return `about $${n.toFixed(2)}`;
}
