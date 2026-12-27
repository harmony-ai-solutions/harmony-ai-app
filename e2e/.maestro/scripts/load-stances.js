// e2e/.maestro/scripts/load-stances.js
//
// Flow 04 setup: read the installed Draconia set, the ten stance look ids and
// the entity id from the host relay, and store what the flow needs in `output`.
// The relay is the host-side bridge to the embedded engine's management API
// (e2e/scripts/bundle-relay.ps1; default port 37242).

var api = (typeof BUNDLE_API_URL !== 'undefined' && BUNDLE_API_URL)
  ? BUNDLE_API_URL
  : 'http://host.docker.internal:37242';

function fail(message) {
  throw new Error('load-stances: ' + message);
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

var detailResp = http.get(api + '/api/avatar/sets/' + setRow.id);
if (!detailResp.ok) fail('GET set detail failed: ' + detailResp.status + ' ' + detailResp.body);
var detail = json(detailResp.body);
var outfit = null;
for (var j = 0; j < (detail.outfits || []).length; j++) {
  if (detail.outfits[j].outfit_id === 'default') {
    outfit = detail.outfits[j];
    break;
  }
}
if (!outfit) fail('default outfit row not found');
var frontId = outfit.look_item_id;
if (!frontId) fail('default outfit has no look_item_id');
var stanceMap = json(outfit.stance_looks_json || '{}');
var requiredStances = [
  'seated',
  'arms_crossed',
  'wand_raised',
  'walking',
  'chin_on_hand',
  'cooking',
  'hands_on_hips',
  'holding_prop',
  'hand_over_mouth',
  'lying'
];
var seenLooks = {};
for (var k = 0; k < requiredStances.length; k++) {
  var key = requiredStances[k];
  if (!stanceMap[key]) fail('stance look missing for ' + key);
  if (stanceMap[key] === frontId) fail('stance ' + key + ' resolves to the front look');
  if (seenLooks[stanceMap[key]]) fail('stance ' + key + ' shares a look with another stance');
  seenLooks[stanceMap[key]] = true;
}

function wait(ms) {
  var until = Date.now() + ms;
  while (Date.now() < until) { /* short polling wait */ }
}

// The chat screen creates the entity when the first conversation opens; poll
// briefly in case the transcript is still initialising.
var entityId = '';
for (var attempt = 0; attempt < 20 && !entityId; attempt++) {
  var entitiesResp = http.get(api + '/api/entities');
  if (entitiesResp.ok) {
    var entities = json(entitiesResp.body);
    for (var entityKey in entities) {
      if (!Object.prototype.hasOwnProperty.call(entities, entityKey)) continue;
      var entity = entities[entityKey];
      if (!entity) continue;
      if (entity.character_profile_id === setRow.profile_id ||
          (entity.character_profile && entity.character_profile.id === setRow.profile_id)) {
        entityId = entityKey;
        break;
      }
    }
  }
  if (!entityId) wait(250);
}
if (!entityId) fail('no chat entity found for profile ' + setRow.profile_id);

output.entityId = entityId;
output.profileId = setRow.profile_id;
output.setRowId = setRow.id;
output.frontLookId = frontId;
output.frontLookText = 'Mounted look: ' + frontId;
output.stanceMapJson = JSON.stringify(stanceMap);
