// e2e/.maestro/scripts/clear-stance.js
//
// Flow 04: clear the held stance by sending a plain neutral expression (the
// stage-input route requires at least one non-empty field, and an empty stance
// on that event means "return to the front look").

var api = (typeof BUNDLE_API_URL !== 'undefined' && BUNDLE_API_URL)
  ? BUNDLE_API_URL
  : 'http://host.docker.internal:37242';

function fail(message) {
  throw new Error('clear-stance: ' + message);
}

if (!output.entityId) fail('output.entityId missing (run load-stances.js first)');

var resp = http.post(api + '/api/development/avatar/stage-input', {
  headers: {
    'Content-Type': 'application/json',
    'X-Admin-API-Key': 'admin'
  },
  body: JSON.stringify({
    entity_id: output.entityId,
    expression_key: 'neutral'
  })
});
if (!resp.ok) fail('clear stance failed: ' + resp.status + ' ' + resp.body);
var data = json(resp.body);
if (!data.delivered_sessions || data.delivered_sessions < 1) {
  fail('clear stance was not delivered: ' + resp.body);
}
if (!data.events || data.events.indexOf('AI_EXPRESSION_UPDATE') < 0) {
  fail('clear stance did not emit AI_EXPRESSION_UPDATE: ' + resp.body);
}

output.expectedLookId = output.frontLookId;
output.expectedLookText = output.frontLookText;
