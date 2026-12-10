import { describe, expect, it } from 'vitest';

import example from '../../master_resume.example.json';
import {
  addTags, formatCost, formToResume, initResumeState, moveItem, onboardingDoneCount,
  parseResumeJson, parseTags, resumeFromState, resumeToForm, summarizeResume,
} from './resumeForm';

describe('résumé form <-> JSON', () => {
  it('round-trips the example résumé unchanged', () => {
    expect(formToResume(resumeToForm(example), example)).toEqual(example);
  });

  it('keeps unknown keys at every level', () => {
    const resume = {
      ...example,
      projects: [{ name: 'Side project' }],
      contact: { ...example.contact, phone: '555-0100' },
      experience: [{ ...example.experience[0], location: 'Remote', tags: ['lead'] }, example.experience[1]],
      education: [{ ...example.education[0], gpa: '3.9' }],
    };
    const out = formToResume(resumeToForm(resume), resume);
    expect(out).toEqual(resume);
    expect(out.projects).toEqual([{ name: 'Side project' }]);
    expect(out.contact.phone).toBe('555-0100');
    expect(out.experience[0].location).toBe('Remote');
    expect(out.education[0].gpa).toBe('3.9');
  });

  it('unknown keys travel with their entry when experience is reordered', () => {
    const resume = { experience: [{ title: 'A', bullets: [], team: 'x' }, { title: 'B', bullets: [] }] };
    const form = resumeToForm(resume);
    const out = formToResume({ ...form, experience: moveItem(form.experience, 0, 1) }, resume);
    expect(out.experience.map((e) => e.title)).toEqual(['B', 'A']);
    expect(out.experience[1].team).toBe('x');
    expect(out.experience[0].team).toBeUndefined();
  });

  it('handles an empty résumé and empty lists', () => {
    const form = resumeToForm({});
    expect(form.experience).toEqual([]);
    expect(form.skills).toEqual([]);
    expect(form.contact.name).toBe('');
    expect(formToResume(form, {})).toEqual({});

    const empties = { contact: {}, summary: '', experience: [], education: [], certifications: [], skills: {} };
    expect(formToResume(resumeToForm(empties), empties)).toEqual(empties);
  });

  it('does not throw on malformed input', () => {
    for (const bad of [null, undefined, 'text', 42, [], { experience: 'nope', skills: 'a, b', contact: [] }]) {
      expect(() => formToResume(resumeToForm(bad), bad)).not.toThrow();
    }
  });

  it('drops blank bullets, blank tags and wholly empty rows on save', () => {
    const form = resumeToForm({});
    form.experience = [
      { title: 'Engineer', company: '', dates: '', bullets: ['  Shipped it  ', '', '   '], extra: {} },
      { title: '', company: '', dates: '', bullets: [''], extra: {} },
    ];
    form.certifications = ['', 'AWS'];
    form.skills = [{ category: 'languages', items: ['Go', ' '] }, { category: '', items: [] }];
    expect(formToResume(form, {})).toEqual({
      experience: [{ title: 'Engineer', company: '', dates: '', bullets: ['Shipped it'] }],
      certifications: ['AWS'],
      skills: { languages: ['Go'] },
    });
  });

  it('keeps a flat skills list flat', () => {
    const resume = { skills: ['Python', 'Go'] };
    expect(formToResume(resumeToForm(resume), resume)).toEqual(resume);
  });

  it('editor state round-trips and summarises', () => {
    expect(resumeFromState(initResumeState(example))).toEqual(example);
    expect(summarizeResume(example)).toMatchObject({ name: 'Nora Halvorsen', roles: 5, bullets: 22, skills: 28, education: 1, certifications: 3 });
  });
});

describe('moveItem', () => {
  it('moves up and down without mutating', () => {
    const list = ['a', 'b', 'c'];
    expect(moveItem(list, 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveItem(list, 2, -1)).toEqual(['a', 'c', 'b']);
    expect(list).toEqual(['a', 'b', 'c']);
  });

  it('is a no-op at the edges and for bad indexes', () => {
    const list = ['a', 'b'];
    expect(moveItem(list, 0, -1)).toBe(list);
    expect(moveItem(list, 1, 1)).toBe(list);
    expect(moveItem(list, 5, -1)).toBe(list);
    expect(moveItem([], 0, 1)).toEqual([]);
  });
});

describe('tags', () => {
  it('parses comma, semicolon and newline lists', () => {
    expect(parseTags(' Python, Go ;Rust\n\n SQL ,')).toEqual(['Python', 'Go', 'Rust', 'SQL']);
    expect(parseTags('')).toEqual([]);
    expect(parseTags(null)).toEqual([]);
  });

  it('adds pasted lists without case-insensitive duplicates', () => {
    expect(addTags(['Python'], 'python, Go, go, Rust')).toEqual(['Python', 'Go', 'Rust']);
    expect(addTags(undefined, 'a')).toEqual(['a']);
  });
});

describe('parseResumeJson', () => {
  it('reports syntax errors and non-objects', () => {
    expect(parseResumeJson('{ nope').error).toMatch(/Not valid JSON/);
    expect(parseResumeJson('[1]').error).toMatch(/JSON object/);
    expect(parseResumeJson('{"summary":"x"}').value).toEqual({ summary: 'x' });
  });
});

describe('setup helpers', () => {
  it('counts done steps', () => {
    expect(onboardingDoneCount(null)).toBe(0);
    expect(onboardingDoneCount({ profile_customized: true, ai_connected: true, complete: false, dismissed: true })).toBe(2);
  });

  it('formats cost estimates', () => {
    expect(formatCost(null)).toBeNull();
    expect(formatCost('abc')).toBeNull();
    expect(formatCost(0.004)).toBe('less than $0.01');
    expect(formatCost(1.234)).toBe('about $1.23');
    expect(formatCost(0)).toBe('no cost');
  });
});

import { nextSetupStep, scoresProvisional } from './resumeForm';
describe('setup step naming (F13)', () => {
  const all = { profile_customized: true, resume_customized: true, ai_connected: true, search_configured: true, has_jobs: true };
  it('names the most important missing step', () => {
    expect(nextSetupStep({ ...all, resume_customized: false, search_configured: false }).text).toMatch(/Add your résumé so jobs are scored against you/);
    expect(nextSetupStep({ ...all, ai_connected: false, resume_customized: false }).flag).toBe('ai_connected');
    expect(nextSetupStep(all)).toBeNull();
    expect(nextSetupStep(null)).toBeNull();
  });
  it('scores are provisional only while the profile or résumé is the example', () => {
    expect(scoresProvisional({ ...all, profile_customized: false })).toBe(true);
    expect(scoresProvisional({ ...all, search_configured: false })).toBe(false);
  });
});
