import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const source=fs.readFileSync(new URL('../src/screens/auth/node/NodePlaylistCollectionScreen.js',import.meta.url),'utf8');
const start=source.indexOf('{exportRequest ? (');
const dialog=source.slice(start,source.indexOf('{pendingImport ? (',start));
test('El diálogo usa estilos rectangulares propios y mantiene las acciones',()=>{
  for (const style of ['exportDialog','exportIcon','exportInputFrame','exportInput','exportCancel','exportSubmit']) {
    const start=source.indexOf(style+': {');
    assert.ok(start>=0);
    const block=source.slice(start,source.indexOf('\n  },',start));
    assert.match(block,/borderRadius: 0/);
  }
  assert.match(dialog,/onSubmitEditing=\{confirmExport\}/);
  assert.match(dialog,/onPress=\{confirmExport\}/);
  assert.match(dialog,/onPress=\{\(\) => setExportRequest\(null\)\}/);
  assert.match(dialog,/accessibilityViewIsModal/);
});
test('Muestra la validación del nombre y desactiva la exportación si no es válido',()=>{
  assert.match(dialog,/disabled=\{busy \|\| !normalizePlaylistFilename\(exportName\)\}/);
  assert.match(dialog,/Escribe un nombre de archivo válido/);
  assert.match(dialog,/Se guardará como: \{normalizePlaylistFilename\(exportName\)\}/);
  assert.match(dialog,/selectTextOnFocus/);
});
