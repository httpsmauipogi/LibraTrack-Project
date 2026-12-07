import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

// Point the app at an isolated database before importing it.
const directory = mkdtempSync(path.join(tmpdir(), 'libratrack-catalog-fields-'));
process.env.DB_STORAGE = path.join(directory, 'catalog.db');

const { startServer } = await import('../index.js');
const { connectDatabase, sequelize } = await import('../models/db.js');

const onePixelPng = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p9sAAAAASUVORK5CYII=',
  'base64'
);

test('book metadata and optional cover upload are stored', async (t) => {
  await connectDatabase();
  const server = await startServer(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  let uploadedCover = null;

  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await sequelize.close();
    if (uploadedCover) {
      try {
        unlinkSync(uploadedCover);
      } catch {
        // The file may already be gone; nothing else to clean up.
      }
    }
    rmSync(directory, { recursive: true, force: true });
  });

  const form = new FormData();
  form.append('title', 'The Pragmatic Programmer');
  form.append('author', 'Andrew Hunt');
  form.append('isbn', '978-0201616224');
  form.append('category', 'Computer Science');
  form.append('shelf', 'CS-202-B');
  form.append('publisher', 'Addison-Wesley');
  form.append('publicationYear', '1999');
  form.append('description', 'A practical guide to software craftsmanship.');
  form.append('quantity', '2');
  form.append('coverImage', new Blob([onePixelPng], { type: 'image/png' }), 'cover.png');

  const created = await fetch(`${base}/api/books`, { method: 'POST', body: form });
  assert.equal(created.status, 201);
  const body = await created.json();
  assert.equal(body.publisher, 'Addison-Wesley');
  assert.equal(body.publicationYear, 1999);
  assert.match(body.description, /software craftsmanship/);
  assert.match(body.coverImage, /^\/uploads\/covers\/cover-\d+-[a-f0-9]+\.png$/);
  uploadedCover = path.resolve(
    path.dirname(new URL(import.meta.url).pathname),
    '..',
    '..',
    'data',
    body.coverImage.replace(/^\//, '')
  );

  const listed = await fetch(`${base}/api/books`);
  assert.equal(listed.status, 200);
  const books = await listed.json();
  const stored = books.find((book) => book.isbn === '978-0201616224');
  assert.ok(stored);
  assert.equal(stored.availabilityStatus, 'available');
  assert.equal(stored.activeLoanCount, 0);
  assert.equal(stored.pendingRequestCount, 0);

  // The fallback is used when a book has no cover image.
  const noCover = await fetch(`${base}/api/books`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      title: 'No Cover Book',
      author: 'Test Author',
      isbn: '978-0000000001',
      category: 'Testing',
      shelf: 'TST-001',
      quantity: '1'
    }).toString()
  });
  assert.equal(noCover.status, 201);
  assert.equal((await noCover.json()).coverImage, null);

  // The cover is served by the shared upload route.
  const image = await fetch(`${base}${body.coverImage}`);
  assert.equal(image.status, 200);
  assert.match(image.headers.get('content-type') || '', /image\/png/);

  const placeholder = await fetch(`${base}/assets/book-placeholder.svg`);
  assert.equal(placeholder.status, 200);
  assert.match(placeholder.headers.get('content-type') || '', /image\/svg\+xml/);
});
