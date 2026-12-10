import { describe, expect, it } from 'vitest';
import { splitSentences } from './sentences';

describe('splitSentences', () => {
  it('splits on full stops, exclamation and question marks followed by a space', () => {
    expect(splitSentences('Strong Python match. Kubernetes is a gap! Is the team remote? Yes.')).toEqual([
      'Strong Python match.',
      'Kubernetes is a gap!',
      'Is the team remote?',
      'Yes.',
    ]);
  });

  it('keeps decimals and version numbers whole', () => {
    expect(splitSentences('Asks for 3.5 years of Go 1.22. Pay is 4.5% above target.')).toEqual([
      'Asks for 3.5 years of Go 1.22.',
      'Pay is 4.5% above target.',
    ]);
  });

  it('does not split after abbreviations such as e.g., i.e., U.S. or etc.', () => {
    expect(splitSentences('Needs cloud tools, e.g. Terraform and AWS. Based in the U.S. Remote is fine.')).toEqual([
      'Needs cloud tools, e.g. Terraform and AWS.',
      'Based in the U.S. Remote is fine.',
    ]);
    expect(splitSentences('Covers tooling (i.e. CI and CD) well. Reports to Dr. Smith.')).toEqual([
      'Covers tooling (i.e. CI and CD) well.',
      'Reports to Dr. Smith.',
    ]);
    expect(splitSentences('Python, Go, etc. are listed. Approx. half the stack matches.')).toEqual([
      'Python, Go, etc. are listed.',
      'Approx. half the stack matches.',
    ]);
  });

  it('does not split before a lower-case word', () => {
    expect(splitSentences('Matches approx. two thirds of the stack.')).toEqual(['Matches approx. two thirds of the stack.']);
  });

  it('keeps a closing quote or bracket with its sentence', () => {
    expect(splitSentences('The posting says "fully remote." Hybrid is mentioned (twice.) Odd.')).toEqual([
      'The posting says "fully remote."',
      'Hybrid is mentioned (twice.)',
      'Odd.',
    ]);
  });

  it('treats line breaks as boundaries and tidies whitespace', () => {
    expect(splitSentences('  First point\nSecond   point.  \n\n Third ')).toEqual(['First point', 'Second point.', 'Third']);
  });

  it('handles empty and odd input', () => {
    expect(splitSentences('')).toEqual([]);
    expect(splitSentences(null)).toEqual([]);
    expect(splitSentences(undefined)).toEqual([]);
    expect(splitSentences('   ')).toEqual([]);
    expect(splitSentences('No full stop at the end')).toEqual(['No full stop at the end']);
    expect(splitSentences('Wait... Then it fits.')).toEqual(['Wait...', 'Then it fits.']);
  });
});
