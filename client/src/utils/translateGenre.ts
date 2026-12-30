const EN_TO_HE_GENRES: Record<string, string> = {
  fiction: 'סיפורת',
  nonfiction: 'עיון',
  'non-fiction': 'עיון',
  'science fiction': 'מדע בדיוני',
  'sci-fi': 'מדע בדיוני',
  scifi: 'מדע בדיוני',
  fantasy: 'פנטזיה',
  'fantasy fiction': 'פנטזיה',
  'fantasy & magic': 'פנטזיה וקסם',
  magic: 'קסם ופנטזיה',
  mystery: 'מתח ומסתורין',
  'mystery & detective': 'מתח ובילוש',
  thriller: 'מותחן',
  thrillers: 'מותחנים',
  suspense: 'מתח',
  crime: 'פשע',
  'true crime': 'פשע אמיתי',
  horror: 'אימה',
  romance: 'רומנטיקה',
  'historical fiction': 'רומן היסטורי',
  historical: 'היסטורי',
  history: 'היסטוריה',
  biography: 'ביוגרפיה',
  'biography & autobiography': 'ביוגרפיה ואוטוביוגרפיה',
  autobiography: 'אוטוביוגרפיה',
  memoir: 'זיכרונות',
  memoirs: 'זיכרונות',
  'juvenile fiction': 'ספרות ילדים ונוער',
  'juvenile nonfiction': 'ספרי עיון לילדים ונוער',
  'juvenile literature': 'ספרות ילדים ונוער',
  'young adult fiction': 'נוער וצעירים',
  'young adult nonfiction': 'עיון לנוער',
  'young adult': 'נוער',
  "children's fiction": 'ספרות ילדים',
  "children's books": 'ספרי ילדים',
  "children's stories": 'סיפורי ילדים',
  children: 'ילדים',
  adventure: 'הרפתקאות',
  'action & adventure': 'אקשן והרפתקאות',
  classics: 'קלאסיקה',
  classic: 'קלאסיקה',
  literary: 'ספרות יפה',
  'literary fiction': 'ספרות יפה',
  'literary criticism': 'ביקורת ספרות',
  'literary collections': 'אסופות ספרותיות',
  'short stories': 'סיפורים קצרים',
  drama: 'דרמה',
  poetry: 'שירה',
  humor: 'הומור',
  humorous: 'הומור',
  satire: 'סאטירה',
  dystopian: 'דיסטופיה',
  'comics & graphic novels': 'קומיקס ורומנים גרפיים',
  'graphic novels': 'רומנים גרפיים',
  comics: 'קומיקס',
  manga: 'מנגה',
  philosophy: 'פילוסופיה',
  psychology: 'פסיכולוגיה',
  'self-help': 'התפתחות אישית',
  'personal growth': 'התפתחות אישית',
  'business & economics': 'עסקים וכלכלה',
  business: 'עסקים',
  economics: 'כלכלה',
  finance: 'פיננסים',
  management: 'ניהול',
  leadership: 'מנהיגות',
  computers: 'מחשבים ותכנות',
  'computer science': 'מדעי המחשב',
  technology: 'טכנולוגיה',
  'technology & engineering': 'טכנולוגיה והנדסה',
  science: 'מדע',
  'popular science': 'מדע פופולרי',
  mathematics: 'מתמטיקה',
  nature: 'טבע',
  medical: 'רפואה',
  medicine: 'רפואה',
  'health & fitness': 'בריאות וכושר',
  health: 'בריאות',
  cooking: 'בישול ואפייה',
  food: 'אוכל ובישול',
  travel: 'טיולים ומסעות',
  art: 'אמנות',
  architecture: 'אדריכלות',
  design: 'עיצוב',
  photography: 'צילום',
  music: 'מוזיקה',
  'performing arts': 'אמנויות הבמה',
  religion: 'דת ואמונה',
  spirituality: 'רוחניות',
  'body, mind & spirit': 'גוף, נפש ורוח',
  'political science': 'מדעי המדינה',
  politics: 'פוליטיקה',
  'social science': 'מדעי החברה',
  sociology: 'סוציולוגיה',
  anthropology: 'אנתרופולוגיה',
  education: 'חינוך',
  law: 'משפטים',
  'family & relationships': 'משפחה וזוגיות',
  'husband and wife': 'זוגיות ומשפחה',
  'married people': 'זוגיות ונישואין',
  marriage: 'נישואין וזוגיות',
  families: 'משפחה',
  family: 'משפחה',
  'family life': 'חיי משפחה',
  'domestic fiction': 'סיפורת משפחתית',
  'psychological thriller': 'מותחן פסיכולוגי',
  'psychological fiction': 'סיפורת פסיכולוגית',
  'mystery & thriller': 'מתח ומסתורין',
  'suspense fiction': 'מותחן ומתח',
  'love stories': 'סיפורי אהבה',
  love: 'אהבה',
  friendship: 'חברות',
  'man-woman relationships': 'מערכות יחסים',
  'interpersonal relations': 'יחסים בין-אישיים',
  'parent and child': 'הורים וילדים',
  'mothers and daughters': 'אימהות ובנות',
  'mothers and sons': 'אימהות ובנים',
  'fathers and sons': 'אבות ובנים',
  'fathers and daughters': 'אבות ובנות',
  'brothers and sisters': 'אחים ואחיות',
  siblings: 'אחים ואחיות',
  'coming of age': 'התבגרות',
  bildungsromans: 'רומן חניכה',
  'detective and mystery stories': 'מתח ובילוש',
  'detective fiction': 'ספרות בלשית',
  'adventure stories': 'סיפורי הרפתקאות',
  'short story': 'סיפורים קצרים',
  'israel': 'ישראל',
  'jerusalem': 'ירושלים',
  'jewish fiction': 'סיפורת יהודית',
  'israeli fiction': 'ספרות ישראלית',
  'hebrew fiction': 'ספרות עברית',
  'holocaust': 'שואה',
  parenting: 'הורות',
  'sports & recreation': 'ספורט ופנאי',
  sports: 'ספורט',
  games: 'משחקים',
  'games & activities': 'משחקים ופעילויות',
  'house & home': 'בית ועיצוב',
  gardening: 'גינון',
  pets: 'חיות מחמד',
  'crafts & hobbies': 'יצירה ותחביבים',
  'foreign language study': 'לימוד שפות',
  'language arts & disciplines': 'שפה ובלשנות',
  reference: 'ספרי עזר',
  'study aids': 'עזרי לימוד',
  war: 'מלחמה',
  'military history': 'היסטוריה צבאית',
  wizards: 'קוסמים ופנטזיה',
  witches: 'מכשפות ופנטזיה',
  'school stories': 'סיפורי בית ספר',
  general: 'כללי',
};

const HE_TO_EN_GENRES: Record<string, string> = {};
for (const [en, he] of Object.entries(EN_TO_HE_GENRES)) {
  if (!HE_TO_EN_GENRES[he]) {
    // Title-case the English canonical label
    HE_TO_EN_GENRES[he] = en
      .split(' ')
      .map((w) => (w === '&' ? w : w.charAt(0).toUpperCase() + w.slice(1)))
      .join(' ');
  }
}

function translateSingleSegment(segment: string, isHebrew: boolean): string {
  const trimmed = segment.trim();
  if (!trimmed) return '';

  if (isHebrew) {
    const key = trimmed.toLowerCase();
    return EN_TO_HE_GENRES[key] ?? trimmed;
  }

  return HE_TO_EN_GENRES[trimmed] ?? trimmed;
}

export function translateGenre(
  genre: string | null | undefined,
  language: string
): string | null {
  if (!genre) return null;
  const trimmed = genre.trim();
  if (!trimmed) return null;

  const isHebrew = language.startsWith('he');

  // 1. Direct exact match (including stripping trailing ", fiction" / "in fiction" Open Library qualifiers)
  if (isHebrew) {
    const lower = trimmed.toLowerCase();
    const direct = EN_TO_HE_GENRES[lower];
    if (direct) return direct;

    const strippedFiction = lower
      .replace(/,\s*fiction$/i, '')
      .replace(/\s+in\s+fiction$/i, '')
      .trim();
    if (strippedFiction !== lower && EN_TO_HE_GENRES[strippedFiction]) {
      return EN_TO_HE_GENRES[strippedFiction];
    }
  } else {
    const direct = HE_TO_EN_GENRES[trimmed];
    if (direct) return direct;
  }

  // 2. Hierarchical Google Books / Open Library categories (e.g. "Fiction / Science Fiction / General" or "Wizards -- Fiction")
  const separatorMatch = trimmed.includes(' / ')
    ? ' / '
    : trimmed.includes(' -- ')
      ? ' -- '
      : null;

  if (separatorMatch) {
    const rawParts = trimmed
      .split(separatorMatch)
      .map((part) => part.trim())
      .filter(Boolean);

    // Drop generic "General" when more specific sub-categories exist
    const meaningfulParts =
      rawParts.length > 1
        ? rawParts.filter((p) => p.toLowerCase() !== 'general')
        : rawParts;

    const translatedParts = meaningfulParts
      .map((part) => translateSingleSegment(part, isHebrew))
      .filter(Boolean);

    // Deduplicate identical translated segments
    const uniqueParts = Array.from(new Set(translatedParts));
    if (uniqueParts.length > 0) {
      return uniqueParts.join(' · ');
    }
  }

  // 3. Compound "&" or "and" fallback if individual halves are known
  if (isHebrew && (trimmed.includes(' & ') || /\s+and\s+/i.test(trimmed))) {
    const parts = trimmed.split(/\s+(?:&|and)\s+/i).map((p) => p.trim());
    const translated = parts.map((p) => EN_TO_HE_GENRES[p.toLowerCase()]);
    if (translated.every(Boolean)) {
      return translated.join(' ו');
    }
  }

  return trimmed;
}
