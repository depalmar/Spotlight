import { describe, expect, it } from 'vitest';

import { fileFormat, fileUrl, filesWord, filterFiles, formatBytes, kindCounts, kindInfo, normalizeFiles, newestFirst } from './filesData';

const RAW = {
  files: [
    { name: 'resume_3.docx', kind: 'resume', job_id: 3, size: 38000, created_at: '2026-12-01T10:00:00Z', modified_at: '2026-12-01T10:00:00Z', job: { id: 3, title: 'Staff Engineer', company: 'Acme Cloud', status: 'applied', archived: false } },
    { name: 'cover_letter_3.docx', kind: 'cover_letter', job_id: 3, size: 37000, created_at: '2026-12-02T10:00:00Z', modified_at: '2026-12-03T09:00:00Z', job: { id: 3, title: 'Staff Engineer', company: 'Acme Cloud', status: 'applied', archived: false } },
    { name: 'tailoring_9.json', kind: 'tailoring', job_id: 9, size: 900, created_at: '2026-11-20T10:00:00Z', modified_at: '2026-11-20T10:00:00Z', job: null },
    { name: 'resume_5.docx', kind: 'resume', job_id: 5, size: 40000, created_at: '2026-12-05T10:00:00Z', modified_at: '2026-12-05T10:00:00Z', job: { id: 5, title: 'Platform Lead', company: 'Lumen Forge', status: 'saved', archived: true } },
    { name: '', kind: 'resume' },
    null,
    { kind: 'resume' },
  ],
};

describe('normalizeFiles', () => {
  it('keeps well-formed entries and maps the fields', () => {
    const files = normalizeFiles(RAW);
    expect(files.map((f) => f.name)).toEqual(['resume_3.docx', 'cover_letter_3.docx', 'tailoring_9.json', 'resume_5.docx']);
    expect(files[0]).toMatchObject({ jobId: 3, size: 38000, modifiedAt: '2026-12-01T10:00:00Z', job: { title: 'Staff Engineer', archived: false } });
    expect(files[2].job).toBeNull();
    expect(files[3].job.archived).toBe(true);
  });

  it('survives a missing or odd payload', () => {
    expect(normalizeFiles(null)).toEqual([]);
    expect(normalizeFiles({ files: 'nope' })).toEqual([]);
  });
});

describe('filterFiles', () => {
  const files = normalizeFiles(RAW);

  it('sorts newest first by modified date', () => {
    expect(newestFirst(files).map((f) => f.name)).toEqual(['resume_5.docx', 'cover_letter_3.docx', 'resume_3.docx', 'tailoring_9.json']);
  });

  it('filters by type, job and search words (any order, accents ignored)', () => {
    expect(filterFiles(files, { kind: 'resume' }).map((f) => f.name)).toEqual(['resume_5.docx', 'resume_3.docx']);
    expect(filterFiles(files, { jobId: 3 }).map((f) => f.name)).toEqual(['cover_letter_3.docx', 'resume_3.docx']);
    expect(filterFiles(files, { query: 'acme resume' }).map((f) => f.name)).toEqual(['resume_3.docx']);
    expect(filterFiles(files, { query: 'RÉSUMÉ lumen' }).map((f) => f.name)).toEqual(['resume_5.docx']);
    expect(filterFiles(files, { query: 'job removed' }).map((f) => f.name)).toEqual(['tailoring_9.json']);
    expect(filterFiles(files, { query: 'cover_letter_3' })).toHaveLength(1);
    expect(filterFiles(files, { query: 'nothing like this' })).toEqual([]);
  });

  it('counts per type within the job filter and the search', () => {
    expect(kindCounts(files)).toEqual({ all: 4, resume: 2, cover_letter: 1, tailoring: 1 });
    expect(kindCounts(files, { jobId: 3 })).toEqual({ all: 2, resume: 1, cover_letter: 1, tailoring: 0 });
    expect(kindCounts(files, { query: 'lumen' })).toEqual({ all: 1, resume: 1, cover_letter: 0, tailoring: 0 });
  });
});

describe('formatting', () => {
  it('formats sizes', () => {
    expect(formatBytes(0)).toBe('0 B');
    expect(formatBytes(900)).toBe('900 B');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(38_000)).toBe('37 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatBytes(-1)).toBe('—');
    expect(formatBytes('x')).toBe('—');
  });

  it('labels types, words and download URLs', () => {
    expect(kindInfo('cover_letter').label).toBe('Cover letter');
    expect(kindInfo('mystery').label).toBe('Document');
    // The format comes from the file, not its kind: tailoring notes are a .docx and, for older ones, a .json.
    expect(fileFormat('tailoring_6.docx')).toBe('DOCX');
    expect(fileFormat('tailoring_6.json')).toBe('JSON');
    expect(fileFormat('resume_3.DOCX')).toBe('DOCX');
    expect(fileFormat('notes')).toBe('');
    expect(fileFormat(null)).toBe('');
    expect(filesWord(1)).toBe('1 file');
    expect(filesWord(3)).toBe('3 files');
    expect(fileUrl('http://127.0.0.1:8001', 'resume_3.docx')).toBe('http://127.0.0.1:8001/api/files/resume_3.docx');
    expect(fileUrl('', '../x y')).toBe('/api/files/..%2Fx%20y');
  });
});
