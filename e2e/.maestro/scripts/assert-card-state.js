// e2e/.maestro/scripts/assert-card-state.js
//
// Flow 06: read the Draconia card profile through the host relay and assert
// which of the two CURRENT STATE lorebook entries is enabled. The valid
// bundle enables First Year and disables After the Battle; the changed-card
// update reverses them. Passing `stateName` as `base` or `postwar` makes the
// script poll briefly while the overwrite or restore request settles.

var api = (typeof BUNDLE_API_URL !== 'undefined' && BUNDLE_API_URL)
  ? BUNDLE_API_URL
  : 'http://host.docker.internal:37242';

function fail(message) {
  throw new Error('assert-card-state: ' + message);
}

var expectedState = '';
try {
  expectedState = stateName;
} catch (e) {
  fail('stateName parameter is missing');
}
if (expectedState !== 'base' && expectedState !== 'postwar') {
  fail('stateName must be base or postwar, got ' + expectedState);
}

var setsResp = http.get(api + '/api/avatar/sets');
if (!setsResp.ok) fail('GET /api/avatar/sets failed: ' + setsResp.status + ' ' + setsResp.body);
var setRows = json(setsResp.body).items || [];
var setRow = null;
for (var i = 0; i < setRows.length; i++) {
  if (setRows[i].set_id === 'soulbits.draconia.default') {
    setRow = setRows[i];
    break;
  }
}
if (!setRow) fail('set soulbits.draconia.default is not installed');
if (!setRow.profile_id) fail('set has no card profile_id');

function readMatches() {
  var profileResp = http.get(api + '/api/character-profiles/' + setRow.profile_id);
  if (!profileResp.ok) return { ok: false, reason: 'GET profile failed: ' + profileResp.status };
  var profile = json(profileResp.body);
  var book = profile.character_book;
  if (typeof book === 'string') {
    book = book.trim() === '' ? {} : json(book);
  }
  if (!book || !book.entries) return { ok: false, reason: 'profile has no character_book.entries' };
  var year1 = null;
  var postwar = null;
  for (var n = 0; n < book.entries.length; n++) {
    var entry = book.entries[n];
    var entryName = String(entry.name || '');
    if (entryName.indexOf('First Year') >= 0) year1 = entry;
    if (entryName.indexOf('After the Battle') >= 0) postwar = entry;
  }
  if (!year1 || !postwar) {
    return { ok: false, reason: 'CURRENT STATE entries not found' };
  }
  var year1On = year1.enabled === true || year1.enabled === 'true' || year1.enabled === 1;
  var postwarOn = postwar.enabled === true || postwar.enabled === 'true' || postwar.enabled === 1;
  var matches = expectedState === 'base'
    ? (year1On && !postwarOn)
    : (!year1On && postwarOn);
  return {
    ok: matches,
    reason: 'FirstYear=' + year1On + ' AfterBattle=' + postwarOn
  };
}

var deadline = Date.now() + 10000;
var lastReason = '';
while (true) {
  var result = readMatches();
  if (result.ok) {
    output.cardState = expectedState;
    break;
  }
  lastReason = result.reason || 'unexpected state';
  if (Date.now() > deadline) {
    fail('expected ' + expectedState + ' card state, last: ' + lastReason);
  }
  var until = Date.now() + 250;
  while (Date.now() < until) { /* brief poll wait */ }
}
