/** Small deterministic PRNG (mulberry32) so simulator data is identical on every start. */
export function createRandom(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int(min: number, max: number) {
      return min + Math.floor(next() * (max - min + 1));
    },
    pick<T>(items: readonly T[]): T {
      const item = items[Math.floor(next() * items.length)];
      if (item === undefined) throw new Error('pick() on empty list');
      return item;
    },
  };
}

export const FIRST_NAMES = [
  'Amira',
  'Omar',
  'Lena',
  'Yusuf',
  'Sofia',
  'Kenji',
  'Maya',
  'Daniel',
  'Nadia',
  'Tariq',
  'Elena',
  'Samuel',
  'Leila',
  'Mateo',
  'Hana',
  'Jonas',
  'Zainab',
  'Lucas',
  'Aisha',
  'Noah',
  'Mariam',
  'Ibrahim',
  'Clara',
  'Ravi',
  'Ines',
  'Felix',
  'Salma',
  'Diego',
  'Freya',
  'Karim',
] as const;

export const LAST_NAMES = [
  'Haddad',
  'Nakamura',
  'Okafor',
  'Silva',
  'Novak',
  'Rahman',
  'Lindqvist',
  'Moreau',
  'Kowalski',
  'Mensah',
  'Ferreira',
  'Aziz',
  'Brennan',
  'Castillo',
  'Dubois',
  'Eriksen',
  'Farouk',
  'Gallagher',
  'Hoffmann',
  'Ivanova',
  'Jensen',
  'Khalil',
  'Lopez',
  'Mahmoud',
  'Nielsen',
  'Osei',
  'Petrov',
] as const;

export function slug(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[^a-zA-Z]/g, '')
    .toLowerCase();
}
