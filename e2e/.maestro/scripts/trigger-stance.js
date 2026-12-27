// e2e/.maestro/scripts/trigger-stance.js
//
// Flow 04: POST one stance to the development stage-input route through the
// host relay, check that the engine delivered an expression update, and store
// the mounted-look label the stage is expected to show.

var api = (typeof BUNDLE_API_URL !== 'undefined' && BUNDLE_API_URL)
  ? BUNDLE_API_URL
  : 'http://host.docker.internal:37242';

function fail(message) {
  throw new Error('trigger-stance: ' + message);
}

var stanceKey = '';
try {
  stanceKey = requestedStance;
} catch (e) {
  fail('requestedStance parameter is missing');
}
if (!stanceKey) fail('requestedStance parameter is empty');

var stanceMap = JSON.parse(output.stanceMapJson || '{}');
var expected = stanceMap[stanceKey];
if (!expected) fail('no expected look id for stance ' + stanceKey);
if (!output.entityId) fail('output.entityId missing (run load-stances.js first)');

var resp = http.post(api + '/api/development/avatar/stage-input', {
  headers: {
    'Content-Type': 'application/json',
    'X-Admin-API-Key': 'admin'
  },
  body: JSON.stringify({
    entity_id: output.entityId,
    stance_key: stanceKey
  })
});
if (!resp.ok) fail('stage-input ' + stanceKey + ' failed: ' + resp.status + ' ' + resp.body);
var data = json(resp.body);
if (!data.delivered_sessions || data.delivered_sessions < 1) {
  fail('stage-input ' + stanceKey + ' was not delivered: ' + resp.body);
}
if (!data.events || data.events.indexOf('AI_EXPRESSION_UPDATE') < 0) {
  fail('stage-input ' + stanceKey + ' did not emit AI_EXPRESSION_UPDATE: ' + resp.body);
}

output.currentStance = stanceKey;
output.expectedLookId = expected;
output.expectedLookText = 'Mounted look: ' + expected;
