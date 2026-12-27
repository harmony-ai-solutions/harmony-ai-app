// e2e/.maestro/scripts/load-vrm.js
//
// Flow 07 setup: after both VRM sets are imported and bound, read the outfit
// rows and appearance ids of the VRM solid and VRM clothes sets. The flow uses
// the ids to activate outfits and to find their picker rows/garment lines.

var api = (typeof BUNDLE_API_URL !== 'undefined' && BUNDLE_API_URL)
  ? BUNDLE_API_URL
  : 'http://host.docker.internal:37242';

function fail(message) {
  throw new Error('load-vrm: ' + message);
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
var solidSet = findSet('soulbits.draconia.vrm-solid');
var clothesSet = findSet('soulbits.draconia.vrm-clothes');
if (!defaultSet) fail('Draconia default set is not installed');
if (!solidSet) fail('VRM solid set is not installed');
if (!clothesSet) fail('VRM clothes set is not installed');
if (!defaultSet.profile_id) fail('Draconia default set has no profile_id');

function getDetail(setRow) {
  var response = http.get(api + '/api/avatar/sets/' + setRow.id);
  if (!response.ok) fail('GET set detail failed: ' + response.status + ' ' + response.body);
  return json(response.body);
}

var solidDetail = getDetail(solidSet);
var clothesDetail = getDetail(clothesSet);

function findOutfit(detail, outfitId) {
  for (var i = 0; i < (detail.outfits || []).length; i++) {
    if (detail.outfits[i].outfit_id === outfitId) return detail.outfits[i];
  }
  return null;
}

var solidDefault = findOutfit(solidDetail, 'default');
var clothesDefault = findOutfit(clothesDetail, 'default');
var clothesBra = findOutfit(clothesDetail, 'bra');
var clothesUndressed = findOutfit(clothesDetail, 'undressed');
if (!solidDefault) fail('VRM solid default outfit is missing');
if (!clothesDefault) fail('VRM clothes default outfit is missing');
if (!clothesBra) fail('VRM clothes bra outfit is missing');
if (!clothesUndressed) fail('VRM clothes undressed outfit is missing');

// The form B base body look is listed in the clothes set detail. Its library
// item id is the id the flow asserts is NOT offered as a picker row and is NOT
// part of any clothes outfit's garment list. Prove the id is the body look by
// finding the same id in the GET /api/avatar/library rows and checking that
// row's role, look_id, name, and set membership. (The app intentionally does
// not render a library look row for role=body; groupLibraryBySet keeps only
// role=look, so the library UI shows this set as 0 looks and 3 outfits.)
var bodyLook = null;
for (var b = 0; b < (clothesDetail.looks || []).length; b++) {
  var candidate = clothesDetail.looks[b];
  if (candidate.role === 'body' ||
      (candidate.name && candidate.name.indexOf('base body') >= 0)) {
    if (bodyLook) fail('more than one body look found in the VRM clothes set');
    bodyLook = candidate;
  }
}
if (!bodyLook || !bodyLook.id) fail('base body look not found in the VRM clothes set detail');
if (bodyLook.role !== 'body') fail('clothes body look has role ' + bodyLook.role + ', expected body');

var libraryResp = http.get(api + '/api/avatar/library');
if (!libraryResp.ok) fail('GET /api/avatar/library failed: ' + libraryResp.status + ' ' + libraryResp.body);
var libraryItems = json(libraryResp.body).items || [];
var bodyLibraryRow = null;
for (var li = 0; li < libraryItems.length; li++) {
  if (libraryItems[li].id === bodyLook.id) {
    bodyLibraryRow = libraryItems[li];
    break;
  }
}
if (!bodyLibraryRow) {
  fail('body look id ' + bodyLook.id + ' has no row in GET /api/avatar/library');
}
if (bodyLibraryRow.role !== 'body') {
  fail('library row ' + bodyLibraryRow.id + ' has role ' + bodyLibraryRow.role + ', expected body');
}
if (bodyLibraryRow.look_id !== 'body') {
  fail('library row ' + bodyLibraryRow.id + ' has look_id ' + bodyLibraryRow.look_id + ', expected body');
}
if (bodyLibraryRow.set_row_id !== clothesSet.id) {
  fail('library row ' + bodyLibraryRow.id + ' belongs to set ' + bodyLibraryRow.set_row_id + ', expected ' + clothesSet.id);
}
if (!bodyLibraryRow.name || bodyLibraryRow.name.indexOf('base body') < 0) {
  fail('library row ' + bodyLibraryRow.id + ' name is not the base body: ' + bodyLibraryRow.name);
}

function garmentIds(outfit) {
  var parsed = json(outfit.garment_item_ids_json || '[]');
  if (!Array.isArray(parsed)) fail('garment_item_ids_json is not an array for outfit ' + outfit.outfit_id);
  return parsed;
}

function garmentCount(outfit) {
  return garmentIds(outfit).length;
}
if (garmentCount(clothesDefault) !== 6) fail('VRM clothes default outfit should carry 6 garments, got ' + garmentCount(clothesDefault));
if (garmentCount(clothesBra) !== 5) fail('VRM clothes bra outfit should carry 5 garments, got ' + garmentCount(clothesBra));
if (garmentCount(clothesUndressed) !== 0) fail('VRM clothes undressed outfit should carry 0 garments, got ' + garmentCount(clothesUndressed));
for (var o = 0; o < (clothesDetail.outfits || []).length; o++) {
  var outfitRow = clothesDetail.outfits[o];
  if (garmentIds(outfitRow).indexOf(bodyLook.id) >= 0) {
    fail('body look ' + bodyLook.id + ' appears in the garment list of outfit ' + outfitRow.outfit_id);
  }
}

var appResp = http.get(api + '/api/avatar/characters/' + defaultSet.profile_id + '/appearances');
if (!appResp.ok) fail('GET appearances failed: ' + appResp.status + ' ' + appResp.body);
var appearances = json(appResp.body).items || [];
var appearanceByOutfit = {};
for (var a = 0; a < appearances.length; a++) {
  var app = appearances[a];
  if (app.outfit_row_id) appearanceByOutfit[app.outfit_row_id] = app.id;
}

function requireAppearance(outfit, label) {
  var id = appearanceByOutfit[outfit.id];
  if (!id) fail('no appearance bound for ' + label + ' outfit row ' + outfit.id);
  return id;
}

var solidDefaultAppearance = requireAppearance(solidDefault, 'VRM solid default');
var clothesDefaultAppearance = requireAppearance(clothesDefault, 'VRM clothes default');
var clothesBraAppearance = requireAppearance(clothesBra, 'VRM clothes bra');
var clothesUndressedAppearance = requireAppearance(clothesUndressed, 'VRM clothes undressed');

output.vrmSolidDefaultRowId = solidDefault.id;
output.vrmClothesDefaultRowId = clothesDefault.id;
output.vrmClothesBraRowId = clothesBra.id;
output.vrmClothesUndressedRowId = clothesUndressed.id;

output.vrmSolidDefaultRowSelector = 'avatar-outfit-' + solidDefault.id;
output.vrmClothesDefaultRowSelector = 'avatar-outfit-' + clothesDefault.id;
output.vrmClothesBraRowSelector = 'avatar-outfit-' + clothesBra.id;
output.vrmClothesUndressedRowSelector = 'avatar-outfit-' + clothesUndressed.id;

output.vrmClothesDefaultGarmentsSelector = 'avatar-outfit-garments-' + clothesDefault.id;
output.vrmClothesBraGarmentsSelector = 'avatar-outfit-garments-' + clothesBra.id;
output.vrmClothesUndressedGarmentsSelector = 'avatar-outfit-garments-' + clothesUndressed.id;

output.vrmSolidDefaultToggleSelector = 'appearance-toggle-' + solidDefaultAppearance;
output.vrmSolidDefaultActiveSelector = 'appearance-active-' + solidDefaultAppearance;
output.vrmClothesDefaultToggleSelector = 'appearance-toggle-' + clothesDefaultAppearance;
output.vrmClothesDefaultActiveSelector = 'appearance-active-' + clothesDefaultAppearance;
output.vrmClothesBraToggleSelector = 'appearance-toggle-' + clothesBraAppearance;
output.vrmClothesBraActiveSelector = 'appearance-active-' + clothesBraAppearance;
output.vrmClothesUndressedToggleSelector = 'appearance-toggle-' + clothesUndressedAppearance;
output.vrmClothesUndressedActiveSelector = 'appearance-active-' + clothesUndressedAppearance;

output.vrmClothesBodyItemId = bodyLook.id;
output.vrmClothesBodyLibraryRowSelector = 'avatar-library-set-look-' + bodyLook.id;
output.vrmClothesBodyPickerSelector = 'appearance-picker-item-' + bodyLook.id;
output.vrmClothesBodyLibraryItemRole = bodyLibraryRow.role;
output.vrmClothesBodyLibraryItemName = bodyLibraryRow.name;
