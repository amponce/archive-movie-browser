import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanMovieTitle, selectMovieMatch, titleCandidates, filmYearFromTitle, hasUnreliableYear, bestStrictMatch, candidateQueries } from './movieMatching.js';

const movie = (id, title, year = '1959') => ({ id, title, release_date: `${year}-01-01`, poster_path: `/${id}.jpg` });

test('title cleaning retains the search service year and punctuation normalization', () => {
  for (const title of ['The Last Man (1964)', 'The Last Man [1964]', 'The Last Man - 1964']) {
    assert.equal(cleanMovieTitle(title), 'The Last Man');
  }
  assert.equal(cleanMovieTitle('  House:  on Haunted Hill! '), 'House on Haunted Hill');
});

test('exact cleaned titles outrank earlier partial matches and prefer the known year', () => {
  const results = [movie(1, 'The Last'), movie(2, 'The Last Man', '1964'), movie(3, 'THE LAST MAN!', '1990')];
  assert.equal(selectMovieMatch(results, 'The Last Man (1990)', 1990).id, 3);
  assert.equal(selectMovieMatch(results, 'The Last Man', 2000).id, 3); // closest year, not just an equal one
  assert.equal(selectMovieMatch(results, 'The Last Man').id, 2);
});

for (const title of ['M', 'The', 'It']) {
  test(`the short title ${title} is not matched by substring alone`, () => {
    const results = [movie(1, 'A Different Film'), movie(2, title)];
    assert.equal(selectMovieMatch(results, 'The City of Missing Men'), null);
    assert.equal(selectMovieMatch(results, title).id, 2);
  });
}

test('close matches must be whole words and a meaningful share of the title', () => {
  const fallback = movie(1, 'A Different Film');
  assert.equal(selectMovieMatch([fallback, movie(2, 'House on Haunted Hill')], 'The House on Haunted Hill').id, 2);
  assert.equal(selectMovieMatch([fallback, movie(2, 'The House on Haunted Hill')], 'House on Haunted Hill').id, 2);
  assert.equal(selectMovieMatch([fallback, movie(2, 'House')], 'House on Haunted Hill'), null);
  assert.equal(selectMovieMatch([fallback, movie(2, 'Alien')], 'Aliens'), null);
});

test('fallback requires a poster and empty results return null', () => {
  assert.equal(selectMovieMatch([], 'Example'), null);
  assert.equal(selectMovieMatch(undefined, 'Example'), null);
  assert.equal(selectMovieMatch([{ title: 'Other' }], 'Example'), null);
  assert.equal(selectMovieMatch([movie(1, 'Other')], 'Example'), null); // an unrelated first result is not a match
  assert.equal(selectMovieMatch([{ ...movie(1, 'Example Film'), vote_count: 50 }], 'Example').id, 1); // a known film with a longer title
  assert.equal(selectMovieMatch([movie(1, 'Example Film')], 'Example'), null, 'an obscure one is not'); 
  assert.equal(selectMovieMatch([movie(1, 'Other'), { id: 2, title: 'Example' }], 'Example').id, 2);
});

// Real Archive.org titles that found no poster, or the wrong one. Years are not sent to TMDB
// (Archive.org years are often the upload year); selection prefers the closest year instead.
const queries = title => titleCandidates(title).map(c => `${c.query}${c.strict ? ' (strict)' : ''}`);

test('titleCandidates strips upload noise, underscores, years and subtitle notes', () => {
  assert.deepEqual(queries('Nosferatu_DVD_quality'), ['Nosferatu']);
  assert.deepEqual(queries('Driller Killer-Uncut'), ['Driller Killer']);
  assert.deepEqual(queries('Nekromantik(1987) ENGLISH HARD SUB'), ['Nekromantik']);
  assert.deepEqual(queries('Nosferatu A Symphony Of Horror 1922'), ['Nosferatu A Symphony Of Horror']);
  assert.deepEqual(queries("Rogue's Tavern"), ["Rogue's Tavern"]);
  assert.deepEqual(queries('1984'), ['1984']);
});

test('titleCandidates tries alternate titles, AKA names and the parts around a separator as strict guesses', () => {
  assert.deepEqual(queries('Das Kabinett des Doktor Caligari ( The Cabinet of Dr. Caligari )'),
    ['Das Kabinett des Doktor Caligari', 'The Cabinet of Dr Caligari (strict)']);
  assert.deepEqual(queries('The Mysterious Rider AKA Mark of the Avenger'),
    ['The Mysterious Rider AKA Mark of the Avenger', 'The Mysterious Rider (strict)', 'Mark of the Avenger (strict)']);
  assert.deepEqual(queries('Silent Horror Film: Nosferatu'), ['Silent Horror Film Nosferatu', 'Silent Horror Film (strict)', 'Nosferatu (strict)']);
  assert.deepEqual(queries('Fright Night: House on Haunted Hill'), ['Fright Night House on Haunted Hill', 'Fright Night (strict)', 'House on Haunted Hill (strict)']);
});

test('titleCandidates ignores generic one-word notes and never returns more than four queries', () => {
  assert.deepEqual(queries('Return To House On Haunted Hill - Lesbian Ghosts scene (Unrated)'),
    ['Return To House On Haunted Hill Lesbian Ghosts scene', 'Return To House On Haunted Hill (strict)', 'Lesbian Ghosts scene (strict)']);
  assert.deepEqual(queries('House on Haunted Hill [1959] - Trailer'), ['House on Haunted Hill Trailer', 'House on Haunted Hill (strict)']);
  assert.deepEqual(queries('Phantom Ship , The'), ['The Phantom Ship']);
  assert.ok(titleCandidates('A Film - B Film - C Film - D Film - E Film').length <= 4);
});

test('filmYearFromTitle reads a year written in the title', () => {
  assert.equal(filmYearFromTitle('House on Haunted Hill (1999)'), 1999);
  assert.equal(filmYearFromTitle('Nosferatu A Symphony Of Horror 1922'), 1922);
  assert.equal(filmYearFromTitle('In The Year 2889'), null);
  assert.equal(filmYearFromTitle('1984'), null);
});

test('same-titled films: the closest year wins, and the oldest when the year is unknown', () => {
  const results = [movie(1, 'The Fast and the Furious', '2001'), movie(2, 'The Fast and the Furious', '1954')];
  assert.equal(selectMovieMatch(results, 'The Fast And The Furious', 1955).id, 2);
  assert.equal(selectMovieMatch(results, 'The Fast And The Furious', 2002).id, 1);
  const nosferatu = [movie(1, 'Nosferatu', '2024'), movie(2, 'Nosferatu', '1922'), movie(3, 'Nosferatu', '1979')];
  assert.equal(selectMovieMatch(nosferatu, 'Nosferatu').id, 2);
});

test('the first-result fallback needs shared words; strict guesses get no fallback at all', () => {
  assert.equal(selectMovieMatch([movie(1, 'The Pawnshop')], "Charlie Chaplin's The Pawnshop").id, 1);
  assert.equal(selectMovieMatch([movie(1, 'Bornless Ones')], 'The House On Haunted Hill'), null);
  assert.equal(selectMovieMatch([movie(1, 'MM 51 Nosferatu')], 'Nosferatu silent F W Murnau'), null);
  assert.equal(selectMovieMatch([movie(1, 'The Pawnshop')], "Charlie Chaplin's The Pawnshop", null, { strict: true }), null);
});

test('bestStrictMatch weighs every part of a split title instead of taking the first that matches', () => {
  const frightNight = movie(1, 'Fright Night', '2016'), house = movie(2, 'House on Haunted Hill', '1959');
  assert.equal(bestStrictMatch([frightNight, house], null).id, 2);
  assert.equal(bestStrictMatch([frightNight, house], 2016).id, 1);
  assert.equal(bestStrictMatch([], 1959), null);
});

test('a match released after the year the upload claims is rejected, not shown as a wrong poster', () => {
  const remake = [movie(1, 'Nosferatu: A Symphony of Horror', '2023')];
  assert.equal(selectMovieMatch(remake, 'Nosferatu A Symphony Of Horror', 1922), null);
  assert.equal(selectMovieMatch(remake, 'Nosferatu A Symphony Of Horror', 2023).id, 1);
  assert.equal(selectMovieMatch(remake, 'Nosferatu A Symphony Of Horror').id, 1);
  assert.equal(selectMovieMatch([movie(1, 'Silent Movie', '1976')], 'Silent Movie', 1922, { strict: true }), null);
  // Archive.org years run late (re-release, VHS date), so an older film is still accepted
  assert.equal(selectMovieMatch([movie(1, 'Nosferatu', '1922')], 'Nosferatu', 1929).id, 1);
  assert.equal(bestStrictMatch([movie(1, 'Fright Night', '2016'), movie(2, 'House on Haunted Hill', '1959')], 1960).id, 2);
});

test('candidateQueries adds short word windows so a film buried in a long upload title is still searched for', () => {
  const has = (title, query) => candidateQueries(title).map(q => q.toLowerCase()).includes(query.toLowerCase());
  assert.ok(has('DEAD AND BURIED TREASURES presents HOUSE ON HAUNTED HILL', 'House On Haunted Hill'));
  assert.ok(has('H 2 House On Haunted Hill ( 1959) Classic Vincent Price Horror Full Movie', 'House On Haunted Hill'));
  assert.ok(has('Nosferatu (1922) KVC VHS Tape (1984) HQ HEVC Transfer', 'Nosferatu'));
  assert.ok(has('Nosferatu The Vamprye by Werner Herzog, 1979.', 'Nosferatu'));
  assert.ok(has('000. BG Nosferatu. 000', 'Nosferatu'));
  assert.ok(has('Nosferatu. 2024.1080p. WEBRip.x 265.10bit. AAC 5.1 [ YTS. MX]', 'Nosferatu'));
});

test('candidateQueries starts with the normal queries, has no duplicates, and stays bounded', () => {
  const queries = candidateQueries('Fright Night: House on Haunted Hill');
  assert.deepEqual(queries.slice(0, 3), ['Fright Night House on Haunted Hill', 'Fright Night', 'House on Haunted Hill']);
  assert.equal(new Set(queries.map(q => q.toLowerCase())).size, queries.length);
  assert.ok(candidateQueries('A Very Long Upload Title With Many Many Words In It That Goes On And On Forever And Ever').length <= 12);
  assert.deepEqual(candidateQueries('M'), ['M']);
  assert.ok(!candidateQueries('The House of the Seven Gables').includes('the'), 'no single stop words');
});

test('catalogue prefixes are removed before query and cover normalization', () => {
  assert.equal(titleCandidates('H 2 House On Haunted Hill ( 1959) Classic Vincent Price Horror Full Movie')[0].query,
    'House On Haunted Hill Classic Vincent Price Horror');
  assert.equal(titleCandidates('000. Bunny Galore House On Haunted Hill')[0].query, 'Bunny Galore House On Haunted Hill');
  assert.equal(titleCandidates('CTCN0030 - Nosferatu')[0].query, 'Nosferatu');
  assert.equal(titleCandidates('302 DEAD AND BURIED TREASURES - The House on Haunted Hill')[0].query,
    'DEAD AND BURIED TREASURES The House on Haunted Hill');
  assert.equal(titleCandidates('302 - Nosferatu')[0].query, 'Nosferatu');
});

test('real numeric and single-letter titles keep their existing normalized queries', () => {
  for (const [title, query] of [
    ['12 Angry Men', '12 Angry Men'], ['3 Women', '3 Women'], ['M', 'M'],
    ['20,000 Leagues Under the Sea', '20 000 Leagues Under the Sea'],
    ['1984', '1984'], ['8 1/2', '8 1 2'], ['THX 1138', 'THX 1138'],
    ['2001: A Space Odyssey', '2001 A Space Odyssey'], ['2010: The Year We Make Contact', '2010 The Year We Make Contact'],
    ['1492: Conquest of Paradise', '1492 Conquest of Paradise'], ['300: Rise of an Empire', '300 Rise of an Empire'],
  ]) assert.equal(titleCandidates(title)[0].query, query);
});

test('omdbQuery picks the one title guess a strict search can find, plus the year if the title states it', async () => {
  const { omdbQuery } = await import('./movieMatching.js');
  assert.deepEqual(omdbQuery('Curtis Harrington\'s "NIGHT TIDE" (1961) HQ 16/9 + movie trailer'), { title: 'NIGHT TIDE', year: 1961 }, 'a quoted phrase is the film');
  assert.deepEqual(omdbQuery('ATHENA (1954) movie trailer'), { title: 'ATHENA', year: 1954 }, 'noise words go');
  assert.deepEqual(omdbQuery('Baran - Hamsay-e khoda (2001) '), { title: 'Baran', year: 2001 }, 'the part before a separator is the title, the rest an alternate');
  assert.deepEqual(omdbQuery('Brain That Wouldn\'t Die Upgrade'), { title: 'Brain That Wouldn\'t Die', year: null });
  assert.deepEqual(omdbQuery('House On Haunted Hill-hd'), { title: 'House On Haunted Hill', year: null });
  assert.deepEqual(omdbQuery(''), null);
});

test("an upload's short title inside an obscure film's longer title is not a match", async () => {
  const { selectMovieMatch } = await import('./movieMatching.js');
  // Tallahassee's Silver Stars Gala (city TV) was shown as "Silver Stars on Red Velvet", a film with 1 vote
  assert.equal(selectMovieMatch([{ id: 1, title: 'Silver Stars on Red Velvet', poster_path: '/p.jpg', vote_count: 1 }], 'Silver Stars'), null);
  // A well-known film still matches its short upload title
  const strangelove = { id: 2, title: 'Dr. Strangelove or: How I Learned to Stop Worrying and Love the Bomb', poster_path: '/p.jpg', vote_count: 6000 };
  assert.equal(selectMovieMatch([strangelove], 'Dr. Strangelove'), strangelove);
  // And the other direction, the film's title inside a longer upload title, is unchanged
  const pawnshop = { id: 3, title: 'The Pawnshop', poster_path: '/p.jpg', vote_count: 2 };
  assert.equal(selectMovieMatch([pawnshop], "Charlie Chaplin's The Pawnshop"), pawnshop);
});

test('hasUnreliableYear flags hosted-movie and episode uploads while keeping real film years', () => {
  for (const title of [
    'Fright Night: House on Haunted Hill (2016)',
    'Terror TV - Episode 202 - House on Haunted Hill (2017)',
    'Tales of Terror Episode 13: House On Haunted Hill (2024)',
    'CREATURE FEATURE: House On Haunted Hill',
    'Fright Night (Host: Bob): House on Haunted Hill (2016)',
    'Beware Theater presents House On Haunted Hill (2018)',
    'Late Night Theatre: Carnival of Souls (2019)',
    'Horror Vault Ep. 4 - Nosferatu (2022)',
    'Horror Vault Ep - Nosferatu (2022)',
    'Horror_Show_Ep_4_Nosferatu (2022)',
    'Fright Night (Ep 3) - House on Haunted Hill (2020)',
    'EP12: House on Haunted Hill (2024)',
    'Spooky Show Season 2 - Night of the Living Dead (2021)',
    'Spooky Show S02E05 - Night of the Living Dead (2021)',
  ]) assert.equal(hasUnreliableYear(title), true, title);

  for (const title of [
    'The Mysterious Rider AKA Mark of the Avenger (1938)',
    '2001: A Space Odyssey (1968)',
    'Open Season (2023)',
    'Compliments of the Season (1930)',
    'CTCN0030: Nosferatu (1922)',
    'The Intruder 1962: William Shatner [1:23:06] 720p Blu Ray',
    'The Stranger: 1946 Film-Noir [1:34:04] Orson Welles, E.G. Robinson',
    'Specter of the Rose (1946) Dir: Ben Hecht, Michael Chekhov - Film Noir',
    'Scarlet Street (Dir: Fritz Lang) (1945)',
    '300: Rise of an Empire (2014)',
    '3:10 to Yuma (1957)',
    'Deep Water (2022)',
    '1984',
    '',
  ]) assert.equal(hasUnreliableYear(title), false, title);
});

test('with `oldest`, the year only rules out later films and the oldest of the rest wins', () => {
  const houses = [movie(1, 'House On Haunted Hill', '2024'), movie(2, 'House on Haunted Hill', '1999'), movie(3, 'House on Haunted Hill', '1959')];
  const options = { strict: true, oldest: true };
  assert.equal(selectMovieMatch(houses, 'House on Haunted Hill', 2017, { strict: true }).id, 2);
  assert.equal(selectMovieMatch(houses, 'House on Haunted Hill', 2017, options).id, 3);
  assert.equal(selectMovieMatch(houses, 'The House on Haunted Hill', 2024, options).id, 3); // close, not exact
  assert.equal(selectMovieMatch(houses, 'House on Haunted Hill', null, options).id, 3);

  const quatermass = [movie(4, 'Quatermass and the Pit', '1967')];
  assert.equal(selectMovieMatch(quatermass, 'Quatermass and the Pit', 1958, options), null);
});

test('with `last`, the film after the show name wins even when the show name is an older film', () => {
  const frightNight = movie(1, 'Fright Night', '1947'), house = movie(2, 'House on Haunted Hill', '1959');
  assert.equal(bestStrictMatch([frightNight, house], 2016).id, 2); // closest to the year
  assert.equal(bestStrictMatch([frightNight, house]).id, 1); // oldest
  assert.equal(bestStrictMatch([frightNight, house], 2016, { last: true }).id, 2);
  assert.equal(bestStrictMatch([frightNight, null], 2016, { last: true }).id, 1); // the last part that matched
  assert.equal(bestStrictMatch([frightNight, house], 1950, { last: true }).id, 1); // a later film is still ruled out
  assert.equal(bestStrictMatch([null, house], 1950, { last: true }), null);
});

test('titleCandidates does not guess that a bare episode or season number is a film', () => {
  assert.deepEqual(queries('Quatermass and the Pit - Episode 3'), ['Quatermass and the Pit Episode 3', 'Quatermass and the Pit (strict)']);
  assert.deepEqual(queries('Quatermass and the Pit - Episode One'), ['Quatermass and the Pit Episode One', 'Quatermass and the Pit (strict)']);
  assert.deepEqual(queries('One Step Beyond - Season 1 (1959)'), ['One Step Beyond Season 1', 'One Step Beyond (strict)']);
  assert.deepEqual(queries('Doctor Who - The Celestial Toymaker: Episode 4 - The Final Test'),
    ['Doctor Who The Celestial Toymaker Episode 4 The Final Test', 'Doctor Who (strict)', 'The Celestial Toymaker (strict)'], 'no extra part is searched');
  assert.deepEqual(queries('Episode 50 (2011)'), ['Episode 50'], 'the whole title is still searched');
});
