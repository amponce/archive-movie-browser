import test from 'node:test';
import assert from 'node:assert/strict';
import { CACHE_VERSION } from './tmdb.js';

let moduleId = 0;
async function makeService(t, stored = null) {
  const storage = new Map(stored ? [['tmdb-poster-cache', stored]] : []);
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key),
  } });
  t.after(() => {
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else delete globalThis.localStorage;
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { default: service, MIN_REQUEST_INTERVAL } = await import(`./tmdb.js?test=${++moduleId}`);
  service.setApiKey('test-key');
  return { service, storage, interval: MIN_REQUEST_INTERVAL };
}

test('movie details use the configured key and throttle, share in-flight work, and persist in cache', async t => {
  const { service, storage } = await makeService(t);
  const details = { title: 'Example', credits: { cast: [], crew: [] } };
  let finish;
  const fetchMock = t.mock.method(globalThis, 'fetch', () => new Promise(resolve => { finish = resolve; }));
  // The real throttle is exercised; only its network request is controlled.
  const throttle = t.mock.method(service, 'throttledFetch');
  const first = service.getMovieDetails(42);
  const second = service.getMovieDetails(42);
  assert.equal(fetchMock.mock.callCount(), 1);
  const url = new URL(fetchMock.mock.calls[0].arguments[0]);
  assert.equal(url.pathname, '/3/movie/42');
  assert.equal(url.searchParams.get('api_key'), 'test-key');
  assert.equal(url.searchParams.get('append_to_response'), 'credits');
  finish({ ok: true, json: async () => details });
  assert.deepEqual(await Promise.all([first, second]), [details, details]);
  assert.deepEqual(await service.getMovieDetails(42), details);
  assert.equal(throttle.mock.callCount(), 1);
  t.mock.timers.tick(2000);
  assert.ok([...Object.values(JSON.parse(storage.get('tmdb-poster-cache')).data)]
    .some(entry => entry.data.title === 'Example'));
});

test('movie details restore persisted data and refetch expired entries', async t => {
  const timestamp = Date.now();
  const cached = { id: 43, title: 'Cached' };
  const { service } = await makeService(t, JSON.stringify({
    version: CACHE_VERSION, timestamp, data: { 'details:43': { data: cached, timestamp } }
  }));
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => ({
    ok: true, json: async () => ({ id: 43, title: 'Fresh' })
  }));
  assert.deepEqual(await service.getMovieDetails(43), cached);
  assert.equal(fetchMock.mock.callCount(), 0);
  t.mock.method(Date, 'now', () => timestamp + 8 * 24 * 60 * 60 * 1000);
  assert.equal((await service.getMovieDetails(43)).title, 'Fresh');
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('failed movie details can be retried, and without a key of its own the browser asks /api/tmdb', async t => {
  const { service } = await makeService(t);
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  let now = Date.now();
  t.mock.method(Date, 'now', () => { now += 100; return now; });
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => ({ ok: false, status: 503 }));
  assert.equal(await service.getMovieDetails(44), null);
  fetchMock.mock.mockImplementation(async () => { throw new Error('offline'); });
  assert.equal(await service.getMovieDetails(44), null);
  fetchMock.mock.mockImplementation(async () => ({ ok: true, json: async () => ({ id: 44 }) }));
  assert.deepEqual(await service.getMovieDetails(44), { credits: { cast: [], crew: [] } });
  assert.equal(fetchMock.mock.callCount(), 3);
  service.setApiKey('');
  await service.getMovieDetails(45);
  const url = fetchMock.mock.calls.at(-1).arguments[0];
  assert.equal(url, '/api/tmdb?path=movie%2F45&append_to_response=credits');
  assert.ok(!url.includes('api_key'), 'the site key never leaves the server');
});

test('profile and backdrop URLs preserve image sizes and handle missing paths', async t => {
  const { service } = await makeService(t);
  assert.equal(service.getProfileUrl('/actor.jpg'), 'https://image.tmdb.org/t/p/w92/actor.jpg');
  assert.equal(service.getProfileUrl('/actor.jpg', 'w185'), 'https://image.tmdb.org/t/p/w185/actor.jpg');
  assert.equal(service.getProfileUrl(null), null);
  assert.equal(service.getBackdropUrl('/scene.jpg', 'w1280'), 'https://image.tmdb.org/t/p/w1280/scene.jpg');
});

test('an exact cleaned title wins over an earlier short substring result', async t => {
  const { service } = await makeService(t);
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ results: [
    { id: 1, title: 'M', poster_path: '/wrong.jpg' },
    { id: 2, title: 'The Last Man', poster_path: '/correct.jpg' },
  ] }) }));
  assert.equal((await service.searchMovie('The Last Man (1964)', 1964)).id, 2);
});

test('movie details persist only displayed fields, six cast members and the director', async t => {
  const { service, storage } = await makeService(t);
  const displayed = {
    title: 'Example Film', tagline: 'An example', overview: 'A test story',
    release_date: '1959-01-01', original_language: 'en', budget: 100000,
    vote_average: 7, runtime: 90, backdrop_path: '/scene.jpg',
    genres: [{ id: 1, name: 'Drama' }],
  };
  const cast = Array.from({ length: 12 }, (_, id) => ({ id, name: `Actor ${id}` }));
  const director = { id: 20, name: 'Example Director', job: 'Director' };
  const response = {
    ...displayed, id: 46, revenue: 1000000, production_companies: [{ name: 'Unused' }],
    similar: { results: [{ id: 47 }] }, recommendations: { results: [{ id: 48 }] },
    credits: { cast, crew: [{ name: 'Composer', job: 'Composer' }, director] },
  };
  const original = structuredClone(response);
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => response }));
  const expected = { ...displayed, credits: { cast: cast.slice(0, 6), crew: [director] } };
  assert.deepEqual(await service.getMovieDetails(46), expected);
  assert.deepEqual(await service.getMovieDetails(46), expected);
  assert.equal(fetchMock.mock.callCount(), 1);
  t.mock.timers.tick(2000);
  const persisted = JSON.parse(storage.get('tmdb-poster-cache')).data['details:46'].data;
  assert.deepEqual(persisted, expected);
  assert.equal('similar' in persisted, false);
  assert.equal('recommendations' in persisted, false);
  assert.equal(persisted.credits.cast.length, 6);
  assert.deepEqual(response, original);
});

test('concurrent requests reserve distinct start times even while earlier responses are pending', async t => {
  const { service, interval } = await makeService(t);
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  const starts = [];
  const finish = [];
  t.mock.method(globalThis, 'fetch', url => {
    starts.push({ url, time: now });
    return new Promise(resolve => finish.push(resolve));
  });
  const requests = Array.from({ length: 24 }, (_, i) => service.throttledFetch(`movie-${i}`));
  assert.deepEqual(starts, [{ url: 'movie-0', time: 10000 }]);
  for (let i = 1; i < 24; i++) {
    now += interval - 1;
    t.mock.timers.tick(interval - 1);
    await Promise.resolve();
    assert.equal(starts.length, i);
    now += 1;
    t.mock.timers.tick(1);
    await Promise.resolve();
    assert.equal(starts.length, i + 1);
    assert.deepEqual(starts[i], { url: `movie-${i}`, time: 10000 + i * interval });
  }
  finish.forEach(resolve => resolve({ ok: true }));
  await Promise.all(requests);
});

test('a failed request does not block later slots and an idle request starts immediately', async t => {
  const { service, interval } = await makeService(t);
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  const starts = [];
  t.mock.method(globalThis, 'fetch', async url => {
    starts.push(now);
    if (url === 'fail') throw new Error('offline');
    return { ok: true };
  });
  const failure = assert.rejects(service.throttledFetch('fail'), /offline/);
  const next = service.throttledFetch('next');
  now += interval;
  t.mock.timers.tick(interval);
  await Promise.all([failure, next]);
  now += 5 * interval;
  await service.throttledFetch('idle');
  assert.deepEqual(starts, [10000, 10000 + interval, 10000 + 6 * interval]);
});

test('searchMovie answers from the poster index without calling TMDB, and asks /api/tmdb for the rest', async t => {
  const { service } = await makeService(t);
  const { setPosterIndex } = await import('./posterIndex.js');
  setPosterIndex({ indexed_film: { i: 7, t: 'Indexed Film', y: 1950, p: '/i.jpg', v: 6, c: 0.9 }, indexed_none: { n: 1, c: 0.9 } });
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => ({ results: [] }) }));
  service.setApiKey('');
  assert.equal((await service.searchMovie('Whatever_upload_title', null, 'indexed_film')).posterPath, '/i.jpg');
  assert.equal(await service.searchMovie('Whatever', null, 'indexed_none'), null);
  assert.equal(fetchMock.mock.callCount(), 0, 'indexed films never reach TMDB');
  assert.equal(await service.searchMovie('Whatever', null, 'not_indexed'), null);
  assert.ok(fetchMock.mock.calls.every(call => call.arguments[0].startsWith('/api/tmdb?path=search%2Fmovie&query=')), 'not indexed: asked through /api/tmdb, lowercased, no key');
  setPosterIndex({});
});

test('cache expiry is per entry even when the old envelope timestamp expired', async t => {
  const now = Date.now();
  const week = 7 * 24 * 60 * 60 * 1000;
  const { service, storage } = await makeService(t, JSON.stringify({
    version: CACHE_VERSION, timestamp: now - 2 * week, data: {
      'fresh-unknown': { data: { id: 1 }, timestamp: now },
      'old-unknown': { data: { id: 2 }, timestamp: now - week - 1 },
      'miss-unknown': { data: null, timestamp: now },
      genres: { data: { 27: 'Horror' }, timestamp: now - 2 * week }
    }
  }));
  assert.equal(service.getFromCache('fresh').found, true);
  assert.deepEqual(service.getFromCache('miss'), { found: true, data: null });
  assert.equal(service.getFromCache('old').found, false);
  assert.deepEqual(await service.getGenres(), { 27: 'Horror' });
  service.setCache('new', null, { id: 3 });
  t.mock.timers.tick(2000);
  const saved = JSON.parse(storage.get('tmdb-poster-cache'));
  assert.equal('old-unknown' in saved.data, false);
  assert.equal('timestamp' in saved, false);
});

test('cache restores and persists only the newest 2000 entries', async t => {
  const now = Date.now();
  const data = Object.fromEntries(Array.from({ length: 2003 }, (_, i) =>
    [`film${i}-unknown`, { data: { id: i }, timestamp: now - 2003 + i }]));
  const { service, storage } = await makeService(t, JSON.stringify({
    version: CACHE_VERSION, timestamp: now, data
  }));
  assert.equal(service.getFromCache('film2').found, false);
  assert.equal(service.getFromCache('film3').found, true);
  service.setCache('new', null, { id: 3000 });
  assert.equal(service.getFromCache('film3').found, false);
  t.mock.timers.tick(2000);
  assert.equal(Object.keys(JSON.parse(storage.get('tmdb-poster-cache')).data).length, 2000);
});

test('failed storage writes retain the last persisted cache', async t => {
  const stored = JSON.stringify({ version: CACHE_VERSION, timestamp: Date.now(), data: {} });
  const { service, storage } = await makeService(t, stored);
  t.mock.method(console, 'warn', () => {});
  t.mock.method(localStorage, 'setItem', () => { throw new Error('quota'); });
  service.setCache('new', null, null);
  t.mock.timers.tick(2000);
  assert.equal(storage.get('tmdb-poster-cache'), stored);
});

test('failed searches remain retryable while successful empty searches cache a miss', async t => {
  const { service } = await makeService(t);
  t.mock.method(console, 'warn', () => {});
  t.mock.method(console, 'error', () => {});
  const request = t.mock.method(service, 'throttledFetch', async () => ({ ok: false, status: 503 }));
  await service.searchMovie('Example');
  assert.equal(service.getFromCache('Example').found, false);
  request.mock.mockImplementation(async () => { throw new Error('offline'); });
  await service.searchMovie('Example');
  assert.equal(service.getFromCache('Example').found, false);
  request.mock.mockImplementation(async () => ({ ok: true, json: async () => ({ results: [] }) }));
  await service.searchMovie('Example');
  assert.deepEqual(service.getFromCache('Example'), { found: true, data: null });
  await service.searchMovie('Example');
  assert.equal(request.mock.callCount(), 3);
});

test('sortByRating waits for every rating, ranks the batch once, and leaves unrated films in their order', async t => {
  const { service } = await makeService(t);
  const ratings = { slow: 8.1, fast: 6.4, failed: new Error('TMDB down') };
  t.mock.method(service, 'searchMovie', async (title, year, identifier) => {
    const rating = ratings[identifier];
    if (rating instanceof Error) throw rating;
    return rating ? { voteAverage: rating } : null;
  });
  const batch = ['unrated-a', 'fast', 'failed', 'slow', 'unrated-b'].map(identifier => ({ identifier, title: identifier, year: 1950 }));
  const sorted = await service.sortByRating(batch);
  assert.deepEqual(sorted.map(m => m.identifier), ['slow', 'fast', 'unrated-a', 'failed', 'unrated-b']);
  assert.equal(batch[0].identifier, 'unrated-a', 'the input is not reordered');
});

test('sortByRating does not wait past its limit for a slow lookup', async t => {
  const { service } = await makeService(t);
  t.mock.method(service, 'searchMovie', async (title, year, identifier) => (identifier === 'stuck'
    ? new Promise(() => {})
    : { voteAverage: 7 }));
  const batch = ['stuck', 'quick'].map(identifier => ({ identifier, title: identifier, year: 1950 }));
  const pending = service.sortByRating(batch);
  await new Promise(resolve => setImmediate(resolve)); // the quick lookup answers first
  t.mock.timers.tick(1500);
  const sorted = await pending;
  assert.deepEqual(sorted.map(m => m.identifier), ['quick', 'stuck']);
});

test('a 429 lookup is retried once after a wait, and a second 429 is not cached', async t => {
  const { service } = await makeService(t);
  t.mock.method(console, 'warn', () => {});
  service.setApiKey('');
  const limited = { ok: false, status: 429, headers: new Headers() };
  const found = { ok: true, status: 200, json: async () => ({ results: [{ id: 9, title: 'Example', poster_path: '/p.jpg' }] }) };
  const replies = [limited, found];
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => replies.shift());
  const throttle = t.mock.method(service, 'throttledFetch');
  const settle = async promise => {
    let done = false;
    promise.finally(() => { done = true; });
    while (!done) {
      await new Promise(resolve => setImmediate(resolve));
      t.mock.timers.tick(1000);
    }
    return promise;
  };
  assert.equal((await settle(service.searchMovie('Example'))).posterPath, '/p.jpg');
  assert.equal(fetchMock.mock.callCount(), 2);
  assert.equal(throttle.mock.callCount(), 2, 'the retry goes through the throttle');

  replies.push(limited, limited);
  assert.equal(await settle(service.searchMovie('Other')), null);
  assert.equal(fetchMock.mock.callCount(), 4, 'only one retry');
  assert.equal(service.getFromCache('Other').found, false);

  replies.push({ ok: false, status: 429, headers: new Headers({ 'Retry-After': '5' }) }, { ok: true, status: 200, json: async () => ({ id: 50 }) });
  const details = service.getMovieDetails(50);
  for (let i = 0; i < 3; i++) await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(4000);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(fetchMock.mock.callCount(), 5, 'Retry-After is honoured');
  assert.deepEqual(await settle(details), { credits: { cast: [], crew: [] } });
  assert.equal(fetchMock.mock.callCount(), 6);
});

test('hosted-movie and episode uploads match the film, not the show name or a later remake', async t => {
  const { service } = await makeService(t);
  let now = Date.now();
  t.mock.method(Date, 'now', () => { now += 100; return now; });
  const catalog = {
    'fright night': [
      { id: 1, title: 'Fright Night', release_date: '2016-01-01', poster_path: '/fn16.jpg' },
      { id: 5, title: 'Fright Night', release_date: '1985-01-01', poster_path: '/fn85.jpg' },
      { id: 6, title: 'Fright Night', release_date: '1947-01-01', poster_path: '/fn47.jpg' }, // older than the film shown
    ],
    'house on haunted hill': [
      { id: 2, title: 'House On Haunted Hill', release_date: '2024-01-01', poster_path: '/h24.jpg' },
      { id: 3, title: 'House on Haunted Hill', release_date: '1999-01-01', poster_path: '/h99.jpg' },
      { id: 4, title: 'House on Haunted Hill', release_date: '1959-01-01', poster_path: '/h59.jpg' },
    ],
    'the mysterious rider': [
      { id: 10, title: 'The Mysterious Rider', release_date: '1921-01-01', poster_path: '/r21.jpg' },
      { id: 11, title: 'The Mysterious Rider', release_date: '1927-01-01', poster_path: '/r27.jpg' },
      { id: 12, title: 'The Mysterious Rider', release_date: '1933-01-01', poster_path: '/r33.jpg' },
      { id: 13, title: 'The Mysterious Rider', release_date: '1938-01-01', poster_path: '/r38.jpg' },
      { id: 14, title: 'The Mysterious Rider', release_date: '1942-01-01', poster_path: '/r42.jpg' },
    ],
    'nosferatu a symphony of horror': [
      { id: 20, title: 'Nosferatu: A Symphony of Horror', release_date: '1922-01-01', poster_path: '/n22.jpg' },
      { id: 21, title: 'Nosferatu: A Symphony of Horror', release_date: '2023-01-01', poster_path: '/n23.jpg' },
    ],
    'quatermass and the pit': [{ id: 30, title: 'Quatermass and the Pit', release_date: '1967-01-01', poster_path: '/q67.jpg' }],
    'framed': [{ id: 31, title: 'Framed', release_date: '1975-01-01', poster_path: '/f75.jpg' }],
    'the intruder': [
      { id: 40, title: 'The Intruder', release_date: '1933-01-01', poster_path: '/i33.jpg' },
      { id: 41, title: 'The Intruder', release_date: '1962-01-01', poster_path: '/i62.jpg' },
    ],
  };
  t.mock.method(globalThis, 'fetch', async url => {
    const query = new URL(url, 'https://example.test').searchParams.get('query');
    return { ok: true, json: async () => ({ results: catalog[query] || [] }) };
  });

  const cases = [
    ['Fright Night: House on Haunted Hill (2016)', 2016, 'House on Haunted Hill (1959)'],
    ['Fright Night: House on Haunted Hill', 2016, 'House on Haunted Hill (1959)'],
    ['Terror TV - Episode 202 - House on Haunted Hill (2017)', 2017, 'House on Haunted Hill (1959)'],
    ['Tales of Terror Episode 13: House On Haunted Hill (2024)', 2024, 'House on Haunted Hill (1959)'],
    ['The Mysterious Rider AKA Mark of the Avenger (1938)', 1938, 'The Mysterious Rider (1938)'],
    ['Nosferatu: A Symphony of Horror (2023)', 2023, 'Nosferatu: A Symphony of Horror (2023)'],
    // A TV episode is not the later film that shares its name
    ['Quatermass and the Pit - Episode 3', 1958, null],
    ['The Lawless Years - Episode 12 - Framed (1959)', 1959, null],
    // The year next to the film's name is the film's, whatever follows the colon
    ['The Intruder 1962: William Shatner [1:23:06] 720p Blu Ray', 1962, 'The Intruder (1962)'],
  ];
  const actual = [];
  for (const [title, year] of cases) {
    const match = await service.searchMovie(title, year);
    actual.push(match && `${match.title} (${match.releaseDate.slice(0, 4)})`);
  }
  assert.deepEqual(actual, cases.map(([, , expected]) => expected));
});
