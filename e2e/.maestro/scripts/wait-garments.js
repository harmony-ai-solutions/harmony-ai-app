// e2e/.maestro/scripts/wait-garments.js
//
// Flow 08: poll the entity snapshot through the host relay until the active
// clothes default appearance's garments_off length equals expectOffCount
// (passed via Maestro env). This makes chip taps deterministic: the UI is
// optimistic and disables chips while the PUT settles.

var api = (typeof BUNDLE_API_URL !== 'undefined' && BUNDLE_API_URL)
  ? BUNDLE_API_URL
  : 'http://host.docker.internal:37242';

function fail(message) {
  throw new Error('wait-garments: ' + message);
}

function wait(ms) {
  var until = Date.now() + ms;
  while (Date.now() < until) { /* short polling wait */ }
}

var entityId = output.entityId;
var appearanceId = output.activeGarmentAppearanceId;
if (!entityId) fail('output.entityId missing (run load-garments.js first)');
if (!appearanceId) fail('output.activeGarmentAppearanceId missing (run load-garments.js first)');
var expectedText = '';
try {
  expectedText = String(expectOffCount);
} catch (e) {
  fail('expectOffCount env parameter is missing');
}
if (!/^[0-6]$/.test(expectedText)) fail('expectOffCount must be 0..6, got ' + expectedText);
var expected = parseInt(expectedText, 10);

var done = false;
var last = '';
for (var attempt = 0; attempt < 80 && !done; attempt++) {
  var resp = http.get(api + '/api/avatar/entities/' + entityId + '/state');
  if (resp.ok) {
    last = resp.body;
    var state = json(resp.body);
    var active = state.active_appearance;
    if (active && active.id === appearanceId) {
      var off = Array.isArray(active.garments_off) ? active.garments_off : [];
      var garments = Array.isArray(active.garments) ? active.garments : [];
      var known = {};
      for (var i = 0; i < garments.length; i++) {
        if (garments[i] && garments[i].library_item_id) {
          known[garments[i].library_item_id] = true;
        }
      }
      var valid = garments.length === 6;
      for (var j = 0; j < off.length; j++) {
        if (!known[off[j]]) valid = false;
      }
      if (valid && off.length === expected) {
        output.lastGarmentsOffCsv = off.join(',');
        output.lastGarmentOffCount = String(off.length);
        output.lastGarmentNsfw = active.nsfw === true ? 'true' : 'false';
        done = true;
      }
    }
  }
  if (!done) wait(250);
}
if (!done) {
  fail('snapshot garments_off did not reach ' + expected + ' for appearance ' + appearanceId + ': ' + last);
}
