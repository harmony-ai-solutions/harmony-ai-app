// e2e/.maestro/scripts/load-garments.js
//
// Flow 08 setup: read the active VRM clothes default outfit from the entity
// snapshot (through the host relay) and expose the six garment chip ids /
// selectors the flow taps. The snapshot's active_appearance carries the
// outfit's garment order (library_item_id + name); the manifest supplies the
// base body's mounted look id asserted on the chat stage.

var api = (typeof BUNDLE_API_URL !== 'undefined' && BUNDLE_API_URL)
  ? BUNDLE_API_URL
  : 'http://host.docker.internal:37242';

function fail(message) {
  throw new Error('load-garments: ' + message);
}

function wait(ms) {
  var until = Date.now() + ms;
  while (Date.now() < until) { /* short polling wait */ }
}

var setsResp = http.get(api + '/api/avatar/sets');
if (!setsResp.ok) fail('GET /api/avatar/sets failed: ' + setsResp.status + ' ' + setsResp.body);
var setRows = json(setsResp.body).items || [];

function findSet(setId) {
  for (var i = 0; i < setRows.length; i++) {
    if (setRows[i].set_id === setId) return setRows[i];
  }
  return null;
}

var defaultSet = findSet('soulbits.draconia.default');
var clothesSet = findSet('soulbits.draconia.vrm-clothes');
if (!defaultSet) fail('Draconia default set is not installed');
if (!clothesSet) fail('VRM clothes set is not installed');
if (!defaultSet.profile_id) fail('default set has no profile_id');
var profileId = defaultSet.profile_id;

// The chat entity carries the profile. A fresh run may have created it in
// flow 04; poll briefly in case the entity is still settling.
var entityId = '';
for (var attempt = 0; attempt < 20 && !entityId; attempt++) {
  var entitiesResp = http.get(api + '/api/entities');
  if (entitiesResp.ok) {
    var entities = json(entitiesResp.body);
    for (var key in entities) {
      if (!Object.prototype.hasOwnProperty.call(entities, key)) continue;
      var entity = entities[key];
      if (!entity) continue;
      if (entity.character_profile_id === profileId ||
          (entity.character_profile && entity.character_profile.id === profileId)) {
        entityId = key;
        break;
      }
    }
  }
  if (!entityId) wait(250);
}
if (!entityId) fail('no chat entity found for profile ' + profileId);

// Wait for the clothes default outfit's activation to reach the snapshot.
var active = null;
var lastState = '';
for (var stateAttempt = 0; stateAttempt < 80 && !active; stateAttempt++) {
  var stateResp = http.get(api + '/api/avatar/entities/' + entityId + '/state');
  if (stateResp.ok) {
    lastState = stateResp.body;
    var state = json(stateResp.body);
    var candidate = state.active_appearance;
    if (candidate &&
        candidate.set_id === 'soulbits.draconia.vrm-clothes' &&
        candidate.outfit_id === 'default' &&
        Array.isArray(candidate.garments) &&
        candidate.garments.length === 6) {
      active = candidate;
      break;
    }
  }
  wait(250);
}
if (!active) {
  fail('active appearance is not the VRM clothes default outfit with 6 garments: ' + lastState);
}

var roles = ['top', 'bottom', 'bra', 'panties', 'socks', 'shoes'];
var byRole = {};
for (var g = 0; g < active.garments.length; g++) {
  var garment = active.garments[g];
  var id = garment && garment.library_item_id;
  var name = garment && garment.name;
  if (!id || !name) fail('snapshot garment is missing library_item_id/name');
  var lower = String(name).toLowerCase();
  var role = '';
  if (/\btop\b/.test(lower)) role = 'top';
  else if (/\bbottom\b/.test(lower)) role = 'bottom';
  else if (/\bbra\b/.test(lower)) role = 'bra';
  else if (/\bpanties\b/.test(lower)) role = 'panties';
  else if (/\bsocks\b/.test(lower)) role = 'socks';
  else if (/\bshoes\b/.test(lower)) role = 'shoes';
  if (!role) fail('unrecognised garment name: ' + name);
  if (byRole[role]) fail('duplicate garment role ' + role + ': ' + name);
  byRole[role] = { id: id, name: name };
}
for (var r = 0; r < roles.length; r++) {
  if (!byRole[roles[r]]) fail('snapshot garment missing for role ' + roles[r]);
}

var manifestResp = http.get(
  api + '/api/avatar/characters/' + profileId +
  '/appearances/' + active.id + '/manifest');
if (!manifestResp.ok) {
  fail('GET appearance manifest failed: ' + manifestResp.status + ' ' + manifestResp.body);
}
var manifest = json(manifestResp.body);
if (!manifest.body || !manifest.body.library_item_id) {
  fail('clothes default manifest has no body library item id');
}
var bodyId = manifest.body.library_item_id;

var topId = byRole.top.id;
var bottomId = byRole.bottom.id;
var braId = byRole.bra.id;
var pantiesId = byRole.panties.id;
var socksId = byRole.socks.id;
var shoesId = byRole.shoes.id;

function chip(id) { return 'appearance-garment-' + id; }
function check(id) { return 'appearance-garment-' + id + '-on'; }

output.entityId = entityId;
output.profileId = profileId;
output.activeGarmentAppearanceId = active.id;
output.mountedBodyLookText = 'Mounted look: ' + bodyId;
output.garmentIdsCsv = [topId, bottomId, braId, pantiesId, socksId, shoesId].join(',');

output.garmentTopLibraryItemId = topId;
output.garmentBottomLibraryItemId = bottomId;
output.garmentBraLibraryItemId = braId;
output.garmentPantiesLibraryItemId = pantiesId;
output.garmentSocksLibraryItemId = socksId;
output.garmentShoesLibraryItemId = shoesId;

output.garmentTopChipSelector = chip(topId);
output.garmentBottomChipSelector = chip(bottomId);
output.garmentBraChipSelector = chip(braId);
output.garmentPantiesChipSelector = chip(pantiesId);
output.garmentSocksChipSelector = chip(socksId);
output.garmentShoesChipSelector = chip(shoesId);

output.garmentTopCheckSelector = check(topId);
output.garmentBottomCheckSelector = check(bottomId);
output.garmentBraCheckSelector = check(braId);
output.garmentPantiesCheckSelector = check(pantiesId);
output.garmentSocksCheckSelector = check(socksId);
output.garmentShoesCheckSelector = check(shoesId);
