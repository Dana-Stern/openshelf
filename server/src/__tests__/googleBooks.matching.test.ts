import { describe, expect, it } from 'vitest';
import {
  isAcceptableMatch,
  normalizeForComparison,
  scoreBookCandidate,
  textSimilarity,
} from '../services/googleBooks.service';
import { pickHebrewWikiGenre } from '../services/hebrewCatalog.service';

describe('Book candidate fuzzy matching', () => {
  describe('normalizeForComparison', () => {
    it('strips punctuation, case, extra spaces, and Hebrew niqqud', () => {
      expect(normalizeForComparison('  The Silent Patient: A Novel! ')).toBe(
        'the silent patient a novel'
      );
      expect(normalizeForComparison('הַמְּטוּפֶּלֶת הַשְּׁקֵטָה')).toBe(
        'המטופלת השקטה'
      );
    });
  });

  describe('textSimilarity', () => {
    it('scores close OCR typos highly in both Hebrew and English', () => {
      expect(textSimilarity('המטופת השקטה', 'המטופלת השקטה')).toBeGreaterThan(
        0.8
      );
      expect(
        textSimilarity('The Silnt Patient', 'The Silent Patient')
      ).toBeGreaterThan(0.85);
      expect(textSimilarity('Frank Herbrt', 'Frank Herbert')).toBeGreaterThan(
        0.85
      );
    });

    it('matches partial author names and subtitles', () => {
      expect(textSimilarity('Rowling', 'J. K. Rowling')).toBeGreaterThan(0.75);
      expect(
        textSimilarity('אלכס מיכאל', 'אלכס מיכאלידס')
      ).toBeGreaterThan(0.8);
    });

    it('scores unrelated titles very low', () => {
      expect(
        textSimilarity('קשקוש מוחלט שלא קיים', 'המטופלת השקטה')
      ).toBeLessThan(0.35);
      expect(
        textSimilarity('Harry Potter', 'The Silent Patient')
      ).toBeLessThan(0.3);
    });
  });

  describe('scoreBookCandidate & isAcceptableMatch', () => {
    it('accepts a book when the title has an OCR typo but the author matches', () => {
      const score = scoreBookCandidate({
        candidateTitles: ['The Silent Patient', 'המטופלת השקטה'],
        candidateAuthor: 'Alex Michaelides',
        extractedTitle: 'המטופת השקטה',
        extractedAuthor: 'אלכס מיכאלידס',
        alternateAuthor: 'Alex Michaelides',
      });

      expect(score.titleScore).toBeGreaterThan(0.8);
      expect(score.authorScore).toBe(1);
      expect(isAcceptableMatch(score, true, true)).toBe(true);
    });

    it('accepts a book when the title is right and the author has an OCR typo', () => {
      const score = scoreBookCandidate({
        candidateTitles: ['Dune'],
        candidateAuthor: 'Frank Herbert',
        extractedTitle: 'Dune',
        extractedAuthor: 'Frank Herbrt',
      });

      expect(score.titleScore).toBe(1);
      expect(score.authorScore).toBeGreaterThan(0.85);
      expect(isAcceptableMatch(score, true, true)).toBe(true);
    });

    it('prefers the candidate whose author matches when two books share a title', () => {
      const wrongAuthor = scoreBookCandidate({
        candidateTitles: ['Dune'],
        candidateAuthor: 'Someone Else',
        extractedTitle: 'Dune',
        extractedAuthor: 'Frank Herbert',
      });
      const rightAuthor = scoreBookCandidate({
        candidateTitles: ['Dune'],
        candidateAuthor: 'Frank Herbert',
        extractedTitle: 'Dune',
        extractedAuthor: 'Frank Herbert',
      });

      expect(rightAuthor.total).toBeGreaterThan(wrongAuthor.total);
    });

    it('rejects unrelated books even if the author matches', () => {
      const score = scoreBookCandidate({
        candidateTitles: ['The Maidens', 'העלמות'],
        candidateAuthor: 'Alex Michaelides',
        extractedTitle: 'קשקוש מוחלט שלא קיים',
        extractedAuthor: 'אלכס מיכאלידס',
        alternateAuthor: 'Alex Michaelides',
      });

      expect(score.authorScore).toBe(1);
      expect(score.titleScore).toBeLessThan(0.35);
      expect(isAcceptableMatch(score, true, true)).toBe(false);
    });
  });

  describe('pickHebrewWikiGenre', () => {
    it('maps Wikidata English genres and Hebrew Wikipedia categories to canonical genres', () => {
      expect(pickHebrewWikiGenre(['war novel'], [])).toBe('Historical Fiction');
      expect(pickHebrewWikiGenre(['popularisation of science'], [])).toBe('Science');
      expect(pickHebrewWikiGenre([], ['קטגוריה:ספרי מתח'])).toBe('Thriller');
      expect(pickHebrewWikiGenre([], ['קטגוריה:רומנים בעברית'])).toBe('Fiction');
      expect(pickHebrewWikiGenre([], ['קטגוריה:ספרי ילדים ונוער'])).toBe("Children's Fiction");
      expect(pickHebrewWikiGenre([], ['קטגוריה:אוטוביוגרפיות'])).toBe('Memoir');
    });
  });
});
