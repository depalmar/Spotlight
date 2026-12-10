// Copy and download Markdown (interview prep, a mock interview's summary).
// The text helpers are pure; copyMarkdown / downloadMarkdown touch the browser.
import { notesToMarkdown } from './notesFormat';

const MAX_PART = 40;

// One file-name part: ASCII letters, digits and single hyphens only.
export function fileNamePart(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_PART)
    .replace(/-+$/, '')
    .toLowerCase();
}

// "interview-prep-acme-staff-engineer.md". Every character is in [A-Za-z0-9-.].
export function markdownFileName(prefix, job, ext = 'md') {
  const parts = [fileNamePart(prefix) || 'notes', fileNamePart(job?.company), fileNamePart(job?.title)].filter(Boolean);
  return `${parts.join('-')}.${ext}`;
}

const heading = (label, job) => {
  const where = [job?.title, job?.company].map((s) => String(s ?? '').replace(/\s+/g, ' ').trim());
  const name = where[0] && where[1] ? `${where[0]} at ${where[1]}` : where[0] || where[1];
  return name ? `# ${label}: ${name}` : `# ${label}`;
};

// The job's interview prep as one Markdown document, as shown on the prep tab.
export function prepMarkdown(job) {
  const body = notesToMarkdown(job?.interview_notes || '').trim();
  return body ? `${heading('Interview prep', job)}\n\n${body}\n` : '';
}

// A finished mock interview's closing summary (the last interviewer message).
export function practiceSummary(conversation) {
  const messages = Array.isArray(conversation?.messages) ? conversation.messages : [];
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    if (messages[i]?.role === 'assistant' && String(messages[i].content || '').trim()) return String(messages[i].content).trim();
  }
  return '';
}

export function practiceMarkdown(conversation) {
  const summary = practiceSummary(conversation);
  return summary ? `${heading('Interview practice summary', conversation?.job)}\n\n${summary}\n` : '';
}

/** Put text on the clipboard. Resolves to true when it worked. */
export async function copyMarkdown(text) {
  try {
    if (!navigator?.clipboard?.writeText) return false;
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false; // insecure context or permission denied
  }
}

/** Save text as a .md file through a temporary object URL. */
export function downloadMarkdown(fileName, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
