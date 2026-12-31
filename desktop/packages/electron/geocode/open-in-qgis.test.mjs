import assert from 'node:assert/strict';
import { test } from 'node:test';

import { qgisProgram } from './open-in-qgis.mjs';

// Guards the Windows branch, which only Windows would run otherwise: a QGIS GeoEngine reports as `<root>\apps\<name>`
// opens by `<root>\bin\<name>-bin.exe`.
test('GeoCode: a Windows QGIS opens by the program its shortcuts start', () => {
  assert.equal(qgisProgram('C:\\Program Files\\QGIS 3.44.15\\apps\\qgis-ltr', 'win32'), 'C:\\Program Files\\QGIS 3.44.15\\bin\\qgis-ltr-bin.exe');
  assert.equal(qgisProgram('D:\\OSGeo4W\\apps\\qgis', 'win32'), 'D:\\OSGeo4W\\bin\\qgis-bin.exe');
});
