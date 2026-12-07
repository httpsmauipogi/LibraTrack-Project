import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import bcrypt from 'bcrypt';

const directory = mkdtempSync(path.join(tmpdir(), 'libratrack-roles-'));
process.env.DB_STORAGE = path.join(directory, 'roles.db');

const { startServer } = await import('../index.js');
const { connectDatabase, sequelize } = await import('../models/db.js');
const { User } = await import('../models/userModel.js');

const post = (base, route, body, cookie) => fetch(`${base}${route}`, {
  method: 'POST',
  headers: {
    'Content-Type': 'application/x-www-form-urlencoded',
    ...(cookie ? { Cookie: cookie } : {})
  },
  body: new URLSearchParams(body).toString(),
  redirect: 'manual'
});

test('registration ignores submitted roles and only admins can promote', async (t) => {
  await connectDatabase();

  const admin = await User.create({
    memberId: 'ADM-ROLE-1',
    name: 'Role Admin',
    email: 'role.admin@libra.local',
    password: await bcrypt.hash('admin-pass-123', 10),
    role: 'admin'
  });
  const member = await User.create({
    memberId: 'MEM-ROLE-1',
    name: 'Role Member',
    email: 'role.member@libra.local',
    password: await bcrypt.hash('member-pass-123', 10),
    role: 'user'
  });

  const server = await startServer(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await sequelize.close();
    rmSync(directory, { recursive: true, force: true });
  });

  // A visitor cannot make themselves an administrator during registration.
  const registered = await post(base, '/register', {
    firstName: 'Self',
    lastName: 'Promoted',
    email: 'self.promoted@libra.local',
    password: 'self-pass-123',
    confirmPassword: 'self-pass-123',
    role: 'admin'
  });
  assert.equal(registered.status, 302);
  const registeredUser = await User.findOne({ where: { email: 'self.promoted@libra.local' } });
  assert.equal(registeredUser.role, 'user');

  // A signed-in non-admin cannot change roles.
  const memberLogin = await post(base, '/login', {
    email: 'role.member@libra.local',
    password: 'member-pass-123'
  });
  assert.equal(memberLogin.status, 302);
  const memberCookie = memberLogin.headers.get('set-cookie');
  const denied = await post(base, `/admin/users/${registeredUser.id}/role`, {
    role: 'admin'
  }, memberCookie);
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.get('location'), '/admin');
  await registeredUser.reload();
  assert.equal(registeredUser.role, 'user');

  // A guest cannot change roles either.
  const guestDenied = await post(base, `/admin/users/${registeredUser.id}/role`, {
    role: 'staff'
  });
  assert.equal(guestDenied.status, 403);
  await registeredUser.reload();
  assert.equal(registeredUser.role, 'user');

  // An administrator can promote a user.
  const adminLogin = await post(base, '/login', {
    email: 'role.admin@libra.local',
    password: 'admin-pass-123'
  });
  assert.equal(adminLogin.status, 302);
  const adminCookie = adminLogin.headers.get('set-cookie');
  const promoted = await post(base, `/admin/users/${registeredUser.id}/role`, {
    role: 'staff'
  }, adminCookie);
  assert.equal(promoted.status, 302);
  assert.equal(promoted.headers.get('location'), '/admin');
  await registeredUser.reload();
  assert.equal(registeredUser.role, 'staff');

  // The last administrator cannot be demoted out of existence.
  const demoteSelf = await post(base, `/admin/users/${admin.id}/role`, {
    role: 'user'
  }, adminCookie);
  assert.equal(demoteSelf.status, 302);
  await admin.reload();
  assert.equal(admin.role, 'admin');

  // The member account is untouched by all of the denied attempts.
  await member.reload();
  assert.equal(member.role, 'user');
});
