import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDriveFileUrl,
  formatFileSize,
  hasReadyDriveFolders,
  normalizeWorkerBaseUrl,
  resolvePhotoDownloadUrl,
  resolvePhotoPreviewUrl,
} from './bridgeApi';
import { GalleryPhoto } from '../types/studio';

test('normalizeWorkerBaseUrl trims trailing slashes and rejects non-HTTP protocols', () => {
  assert.equal(
    normalizeWorkerBaseUrl('https://nostaldern-bridge.workers.dev///'),
    'https://nostaldern-bridge.workers.dev',
  );
  assert.equal(normalizeWorkerBaseUrl('javascript:alert(1)'), '');
  assert.equal(normalizeWorkerBaseUrl(''), '');
});

test('buildDriveFileUrl constructs inline preview and uncompressed download URLs', () => {
  const base = 'https://nostaldern-bridge.workers.dev/';
  assert.equal(
    buildDriveFileUrl(base, '1AbCdEfGhIjKlMnOpQr'),
    'https://nostaldern-bridge.workers.dev/api/drive/file/1AbCdEfGhIjKlMnOpQr',
  );
  assert.equal(
    buildDriveFileUrl(base, '1AbCdEfGhIjKlMnOpQr', {
      download: true,
      name: 'IMG 5201.JPG',
    }),
    'https://nostaldern-bridge.workers.dev/api/drive/file/1AbCdEfGhIjKlMnOpQr?download=1&name=IMG+5201.JPG',
  );
});

test('resolvePhotoPreviewUrl and resolvePhotoDownloadUrl prefer Drive Worker endpoints when driveFileId exists', () => {
  const photo: GalleryPhoto = {
    id: 'drv-1',
    filename: 'NOEL_01.JPG',
    rawFilename: 'NOEL_01.CR2',
    previewUrl: 'https://fallback.example/preview.jpg',
    finalUrl: 'https://fallback.example/final.jpg',
    selected: false,
    tier: 'basic',
    tags: [],
    note: '',
    driveFileId: '1DriveFileIdExample999',
    folderType: 'retouch',
  };

  const base = 'https://bridge.nostaldern.workers.dev';
  assert.equal(
    resolvePhotoPreviewUrl(photo, base),
    'https://bridge.nostaldern.workers.dev/api/drive/file/1DriveFileIdExample999',
  );
  assert.equal(
    resolvePhotoDownloadUrl(photo, base),
    'https://bridge.nostaldern.workers.dev/api/drive/file/1DriveFileIdExample999?download=1&name=NOEL_01.JPG',
  );
});

test('hasReadyDriveFolders and formatFileSize validate folder completeness and human sizes', () => {
  assert.equal(
    hasReadyDriveFolders({
      rootFolderId: 'root1',
      rawFolderId: 'raw1',
      retouchFolderId: 'retouch1',
    }),
    true,
  );
  assert.equal(hasReadyDriveFolders({ rootFolderId: 'root1', rawFolderId: 'raw1' }), false);
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(409600), '400 KB');
  assert.equal(formatFileSize(5 * 1024 * 1024), '5.0 MB');
});
