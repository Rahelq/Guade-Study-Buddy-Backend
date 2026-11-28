require('dotenv').config();
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { randomUUID } = require('node:crypto');
const { io: connectClient } = require('socket.io-client');
const User = require('../src/models/User');
const StudySession = require('../src/models/StudySession');
const Interest = require('../src/models/Interest');
const BuddyGroup = require('../src/models/BuddyGroup');
const Post = require('../src/models/Post');
const Message = require('../src/models/Message');
const Blacklist = require('../src/models/Blacklist');
function testApp() {
  const app = require('express')();
  app.use(require('express').json());
  for (const [name, file] of Object.entries({
    users: 'userRoutes',
    sessions: 'studySessionRoutes',
    interests: 'interestRoutes',
    buddies: 'buddyRoutes',
    posts: 'postRoutes',
    chat: 'chatRoutes',
    search: 'searchRoutes',
    profile: 'profileRoutes',
    auth: 'googleAuthRoutes',
  }))
    app.use('/api/' + name, require('../src/routes/' + file));
  app.use(require('../src/utils/apiHelpers').errorHandler);
  const server = require('http').createServer(app);
  const io = new (require('socket.io').Server)(server);
  app.set('io', io);
  require('../src/socket/chatSocket')(io);
  return { server, io };
}
async function run(options = {}) {
  const accounts = [],
    sessions = [],
    groups = [],
    posts = [],
    sockets = [];
  let owned,
    base,
    phase = 'database',
    checks = 0,
    failure;
  const log = (...args) => {
    if (!options.quiet) console.log(...args);
  };
  async function check(name, fn) {
    phase = name;
    await fn();
    checks++;
    log('PASS: ' + name);
  }
  async function api(method, path, who, body, status = 200) {
    const response = await fetch(base + path, {
      method,
      headers: {
        ...(who ? { Authorization: 'Bearer ' + who.token } : {}),
        ...(body && !(body instanceof FormData)
          ? { 'Content-Type': 'application/json' }
          : {}),
      },
      body:
        body instanceof FormData
          ? body
          : body
            ? JSON.stringify(body)
            : undefined,
      signal: AbortSignal.timeout(20000),
    });
    const result = await response.json();
    assert.equal(
      response.status,
      status,
      method +
        ' ' +
        path.replace(/(\/reset-password\/)[^/?]+/g, '$1[redacted]') +
        ' returned ' +
        response.status +
        ' (expected ' +
        status +
        '); ' +
        (result.message || result.error || '')
    );
    return result;
  }
  function connect(who) {
    const socket = connectClient(base, {
      auth: who ? { token: who.token } : {},
      transports: ['websocket'],
      reconnection: false,
      autoConnect: false,
      timeout: 10000,
    });
    sockets.push(socket);
    return new Promise((resolve, reject) => {
      socket.once('connect', () => resolve(socket));
      socket.once('connect_error', reject);
      socket.connect();
    });
  }
  const ack = (socket, event, data) =>
    socket.timeout(10000).emitWithAck(event, data);
  const disconnected = (socket) =>
    new Promise((resolve, reject) => {
      if (!socket.connected) return resolve();
      const timer = setTimeout(
        () =>
          reject(
            new Error(
              'Socket was not disconnected after token revocation/expiry'
            )
          ),
        10000
      );
      socket.once('disconnect', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  try {
    await mongoose.connect(
      options.uri || process.env.MONGO_URI || process.env.MONGODB_URI,
      { autoIndex: false, autoCreate: false, serverSelectionTimeoutMS: 10000 }
    );
    await mongoose.connection.db.admin().ping();
    if (options.ephemeral) {
      owned = testApp();
      await new Promise((r) => owned.server.listen(0, '127.0.0.1', r));
      base = 'http://127.0.0.1:' + owned.server.address().port;
    } else {
      const target = new URL(
        process.env.BACKEND_LIVE_BASE_URL || 'http://localhost:5050'
      );
      assert.ok(
        ['localhost', '127.0.0.1'].includes(target.hostname) &&
          target.protocol === 'http:' &&
          !target.username &&
          !target.password &&
          target.pathname === '/' &&
          !target.search &&
          !target.hash
      );
      base = target.origin;
    }
    const marker = 'backendcheck' + randomUUID().replaceAll('-', '');
    await check('three real registrations and logins', async () => {
      for (let i = 0; i < 3; i++) {
        const email = marker + i + '@example.com',
          password = randomUUID() + '!Aa1';
        const created = await api(
          'POST',
          '/api/users/register',
          null,
          { name: marker + i, username: marker + i, email, password },
          201
        );
        const who = { id: created.user.id, token: created.token, email };
        accounts.push(who);
        const login = await api('POST', '/api/users/login', null, {
          email,
          password,
        });
        who.token = login.token;
      }
    });
    const [a, b, c] = accounts;
    await check(
      'unauthenticated module writes and private reads rejected',
      async () => {
        for (const [method, path, body] of [
          ['POST', '/api/buddies/groups', { name: 'Denied', creator: a.id }],
          ['GET', '/api/interests/notifications'],
          ['GET', '/api/chat/messages?recipientId=' + b.id],
          ['POST', '/api/posts', { content: 'Denied' }],
          ['GET', '/api/sessions'],
        ])
          await api(method, path, null, body, 401);
      }
    );
    let privateGroup, publicGroup;
    await check(
      'buddy groups derive creator from JWT and protect private membership',
      async () => {
        privateGroup = await api(
          'POST',
          '/api/buddies/groups',
          a,
          { name: marker, privacy: 'private', creator: c.id },
          201
        );
        groups.push(privateGroup._id);
        assert.equal(privateGroup.creator, a.id);
        publicGroup = await api(
          'POST',
          '/api/buddies/groups',
          a,
          { name: marker + ' public' },
          201
        );
        groups.push(publicGroup._id);
        await api(
          'GET',
          '/api/buddies/groups/' + privateGroup._id,
          b,
          undefined,
          403
        );
        await api(
          'POST',
          '/api/buddies/groups/' + privateGroup._id + '/invite',
          c,
          {},
          403
        );
        await api(
          'POST',
          '/api/buddies/groups/' + privateGroup._id + '/join',
          b,
          { userId: c.id },
          403
        );
        await api(
          'POST',
          '/api/buddies/groups/' + privateGroup._id + '/join',
          b,
          {},
          403
        );
        await api(
          'POST',
          '/api/buddies/groups/' + publicGroup._id + '/join',
          c,
          {}
        );
        await api(
          'POST',
          '/api/buddies/groups/' + publicGroup._id + '/join',
          c,
          {}
        );
        const group = await api(
          'GET',
          '/api/buddies/groups/' + publicGroup._id,
          a
        );
        assert.equal(group.members.filter((x) => x._id === c.id).length, 1);
      }
    );
    await check(
      'private join requests require owner approval and hide invitations',
      async () => {
        await api(
          'POST',
          '/api/buddies/groups/' + privateGroup._id + '/request',
          b,
          { message: 'Test join' }
        );
        await api(
          'GET',
          '/api/buddies/groups/' + privateGroup._id + '/requests',
          c,
          undefined,
          403
        );
        await api(
          'POST',
          '/api/buddies/groups/' + privateGroup._id + '/approve',
          c,
          { userId: b.id },
          403
        );
        const requests = await api(
          'GET',
          '/api/buddies/groups/' + privateGroup._id + '/requests',
          a
        );
        assert.equal(requests.length, 1);
        await api(
          'POST',
          '/api/buddies/groups/' + privateGroup._id + '/approve',
          a,
          { userId: b.id }
        );
        const details = await api(
          'GET',
          '/api/buddies/groups/' + privateGroup._id,
          b
        );
        assert.ok(!details.invitationLink);
        assert.ok(!details.pendingRequests);
        await api(
          'PUT',
          '/api/buddies/groups/' + privateGroup._id,
          b,
          { name: 'Denied' },
          403
        );
        await api('PUT', '/api/buddies/groups/' + privateGroup._id, a, {
          description: 'Updated',
        });
        await api(
          'POST',
          '/api/buddies/groups/' + privateGroup._id + '/request',
          c,
          { message: 'Decline test' }
        );
        await api(
          'POST',
          '/api/buddies/groups/' + privateGroup._id + '/decline',
          a,
          { userId: c.id }
        );
      }
    );
    const future = new Date(Date.now() + 30 * 60000).toISOString();
    const body = {
      title: marker,
      description: 'Mathematics ' + marker,
      subject: marker,
      courseCode: 'TEST101',
      dateTime: future,
      duration: 45,
      maxParticipants: 2,
      location: 'Campus library',
      tags: [marker],
    };
    let session, groupSession;
    await check('study-session creation and ownership checks', async () => {
      session = await api(
        'POST',
        '/api/sessions',
        a,
        {
          ...body,
          creator: c.id,
          currentParticipants: 99,
          interestedUsers: [{ user: c.id, status: 'accepted' }],
        },
        201
      );
      sessions.push(session._id);
      assert.equal(session.creator, a.id);
      assert.equal(session.currentParticipants, 1);
      assert.equal(session.interestedUsers.length, 0);
      await api(
        'PUT',
        '/api/sessions/' + session._id,
        b,
        { title: 'Denied' },
        403
      );
      await api('DELETE', '/api/sessions/' + session._id, c, undefined, 403);
      await api('POST', '/api/sessions', a, { ...body, duration: 0 }, 400);
      await api('GET', '/api/sessions/invalid', a, undefined, 400);
      await api('PUT', '/api/sessions/' + session._id, a, {
        title: marker + ' updated',
        creator: c.id,
      });
      const row = await api('GET', '/api/sessions/' + session._id, b);
      assert.equal(row.creator._id, a.id);
      assert.ok(!row.interestedUsers);
    });
    await check(
      'session interests cannot be approved or read by unrelated students',
      async () => {
        await api(
          'POST',
          '/api/sessions/' + session._id + '/interest',
          b,
          { message: 'Join A' },
          201
        );
        await api(
          'POST',
          '/api/interests/' + session._id,
          c,
          { message: 'Join B' },
          201
        );
        await api('GET', '/api/buddies/requests', a);
        await api(
          'GET',
          '/api/interests/' + session._id + '/all',
          b,
          undefined,
          403
        );
        await api(
          'PUT',
          '/api/interests/' + session._id + '/users/' + b.id,
          c,
          { status: 'accepted' },
          403
        );
        await api(
          'GET',
          '/api/interests/user?userId=' + a.id,
          b,
          undefined,
          403
        );
      }
    );
    await check(
      'interest aliases stay synchronized; repeated approval cannot overcount',
      async () => {
        await api(
          'PUT',
          '/api/sessions/' + session._id + '/interest/' + b.id,
          a,
          { status: 'accepted' }
        );
        await api(
          'PUT',
          '/api/interests/' + session._id + '/users/' + b.id,
          a,
          { status: 'accepted' }
        );
        const row = await api('GET', '/api/sessions/' + session._id, a);
        assert.equal(row.currentParticipants, 2);
        assert.equal(row.isFull, true);
        assert.equal(
          row.interestedUsers.find((x) => x.user._id === b.id).status,
          'accepted'
        );
        await api(
          'PUT',
          '/api/interests/' + session._id + '/users/' + c.id,
          a,
          { status: 'accepted' },
          409
        );
        const requests = await api(
          'GET',
          '/api/interests/' + session._id + '/all',
          a
        );
        assert.equal(
          requests.interests.find((x) => x.user._id === c.id).status,
          'pending'
        );
        const buddies = await api('GET', '/api/buddies/my', a);
        assert.ok(buddies.some((x) => x._id === b.id));
        const upcoming = await api('GET', '/api/sessions/upcoming/hour', b);
        assert.ok(upcoming.sessions.some((x) => x._id === session._id));
      }
    );
    await check(
      'notifications belong to the authenticated user and mark-read counts are correct',
      async () => {
        const mine = await api('GET', '/api/interests/notifications', b);
        assert.ok(mine.unreadCount >= 1);
        const notification = mine.notifications.find(
          (x) => x.sessionId === session._id
        );
        assert.ok(notification);
        const forbidden = await api(
          'PUT',
          '/api/interests/notifications/read',
          c,
          { notificationIds: [notification._id] }
        );
        assert.equal(forbidden.updatedCount, 0);
        const marked = await api(
          'PUT',
          '/api/interests/notifications/read',
          b,
          { notificationIds: [notification._id] }
        );
        assert.equal(marked.updatedCount, 1);
        const repeated = await api(
          'PUT',
          '/api/interests/notifications/read',
          b,
          { notificationIds: [notification._id] }
        );
        assert.equal(repeated.updatedCount, 0);
      }
    );
    await check(
      'cancelling interest frees capacity and preserves valid session status',
      async () => {
        await api(
          'DELETE',
          '/api/interests/' + session._id,
          b,
          { userId: c.id },
          403
        );
        await api('DELETE', '/api/interests/' + session._id, b, {});
        let row = await api('GET', '/api/sessions/' + session._id, a);
        assert.equal(row.currentParticipants, 1);
        assert.equal(row.status, 'active');
        await api(
          'PUT',
          '/api/interests/' + session._id + '/users/' + c.id,
          a,
          { status: 'accepted' }
        );
        await api(
          'PUT',
          '/api/interests/' + session._id + '/users/' + c.id,
          a,
          { status: 'rejected' }
        );
        row = await api('GET', '/api/sessions/' + session._id, a);
        assert.equal(row.currentParticipants, 1);
        await api('POST', '/api/interests/' + session._id, b, {}, 201);
      }
    );
    await check(
      'simultaneous approvals respect capacity transactionally',
      async () => {
        await api(
          'PUT',
          '/api/interests/' + session._id + '/users/' + c.id,
          a,
          { status: 'pending' }
        );
        const paths = [b, c].map(
          (who) => '/api/interests/' + session._id + '/users/' + who.id
        );
        const responses = await Promise.all(
          paths.map((path) =>
            fetch(base + path, {
              method: 'PUT',
              headers: {
                Authorization: 'Bearer ' + a.token,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ status: 'accepted' }),
            })
          )
        );
        assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
        assert.equal(
          (await api('GET', '/api/sessions/' + session._id, a))
            .currentParticipants,
          2
        );
      }
    );
    await check(
      'search counts, pagination, location and available-spots filters match results',
      async () => {
        const advanced = await api(
          'GET',
          '/api/search/advanced?subject=' +
            marker +
            '&location=Campus%20library',
          b
        );
        assert.equal(advanced.totalResults, 1);
        assert.equal(advanced.sessions.length, 1);
        const text = await api('GET', '/api/search/text?query=' + marker, b);
        assert.ok(text.results.some((x) => x._id === session._id));
        const spaces = await api(
          'GET',
          '/api/search/available-spots?subject=' + marker,
          b
        );
        assert.ok(!spaces.sessions.some((x) => x._id === session._id));
        assert.equal(spaces.totalResults, 0);
        await api(
          'GET',
          '/api/search/subject/' + marker + '?page=2&limit=1',
          b
        );
        await api('GET', '/api/search/advanced?page=0', b, undefined, 400);
        await api(
          'GET',
          '/api/search/date-range?startDate=wrong&endDate=wrong',
          b,
          undefined,
          400
        );
      }
    );
    await check(
      'private group sessions and specialized session types work together',
      async () => {
        groupSession = await api(
          'POST',
          '/api/sessions',
          a,
          {
            ...body,
            title: marker + ' group',
            group: privateGroup._id,
            sessionType: 'GroupSession',
            groupName: marker,
            groupSize: 3,
            maxParticipants: 3,
            studyFormat: 'discussion',
            prerequisites: ['Vectors'],
            agenda: [{ topic: 'Matrices', duration: 10 }],
            materials: [{ title: 'Notes', link: 'https://example.com/notes' }],
            recurring: { isRecurring: true, frequency: 'weekly' },
          },
          201
        );
        sessions.push(groupSession._id);
        assert.equal(groupSession.studyFormat, 'discussion');
        assert.equal(groupSession.prerequisites[0], 'Vectors');
        assert.equal(groupSession.agenda[0].topic, 'Matrices');
        assert.equal(groupSession.materials[0].title, 'Notes');
        assert.equal(groupSession.recurring.isRecurring, true);
        await api(
          'GET',
          '/api/sessions/' + groupSession._id,
          c,
          undefined,
          403
        );
        const hidden = await api(
          'GET',
          '/api/search/advanced?subject=' + marker,
          c
        );
        assert.ok(!hidden.sessions.some((x) => x._id === groupSession._id));
        const next = await api(
          'GET',
          '/api/sessions/groups/' + privateGroup._id + '/next',
          b
        );
        assert.equal(next._id, groupSession._id);
        await api(
          'GET',
          '/api/sessions/groups/' + privateGroup._id + '/upcoming',
          b
        );
        await api(
          'PUT',
          '/api/sessions/sessions/' + groupSession._id + '/topics',
          a,
          { topics: [{ name: 'Matrix practice' }] }
        );
        await api(
          'PUT',
          '/api/sessions/sessions/' + groupSession._id + '/group-details',
          a,
          { groupDetails: { language: 'English' } }
        );
        for (const extra of [
          {
            sessionType: 'OneOnOneSession',
            maxParticipants: 2,
            preferredStudyStyle: 'review',
            preferredStudyTopics: ['Matrices'],
            languagePreference: 'English',
          },
          {
            sessionType: 'QuickSession',
            topicFocus: 'Algebra',
            studyType: 'question',
            maxDuration: 60,
            urgency: 'high',
          },
        ]) {
          const row = await api(
            'POST',
            '/api/sessions',
            a,
            { ...body, ...extra },
            201
          );
          sessions.push(row._id);
          assert.equal(row.__t, extra.sessionType);
          const list = await api(
            'GET',
            '/api/sessions/filter/type/' + extra.sessionType,
            a
          );
          assert.ok(list.sessions.some((x) => x._id === row._id));
        }
        await api(
          'DELETE',
          '/api/buddies/groups/' + privateGroup._id,
          a,
          undefined,
          409
        );
        await api(
          'GET',
          '/api/sessions/sessions/' + groupSession._id + '/agora-token',
          c,
          undefined,
          403
        );
        if (!process.env.AGORA_APP_ID || !process.env.AGORA_APP_CERTIFICATE)
          await api(
            'GET',
            '/api/sessions/sessions/' + groupSession._id + '/agora-token',
            a,
            undefined,
            503
          );
      }
    );
    let post;
    await check(
      'post CRUD, likes, comments, save/unsave and shares persist',
      async () => {
        post = await api(
          'POST',
          '/api/posts',
          a,
          { content: marker, user: c.id },
          201
        );
        posts.push(post._id);
        assert.equal(post.user, a.id);
        await api(
          'PUT',
          '/api/posts/' + post._id,
          b,
          { content: 'Denied' },
          403
        );
        await api('PUT', '/api/posts/' + post._id, a, {
          content: marker + ' updated',
        });
        assert.equal(
          (await api('PUT', '/api/posts/' + post._id + '/like', b, {})).likes,
          1
        );
        assert.equal(
          (await api('PUT', '/api/posts/' + post._id + '/like', b, {})).likes,
          0
        );
        const comment = await api(
          'POST',
          '/api/posts/' + post._id + '/comments',
          b,
          { text: 'Test comment' },
          201
        );
        await api(
          'DELETE',
          '/api/posts/' + post._id + '/comments/' + comment._id,
          c,
          undefined,
          403
        );
        await api(
          'DELETE',
          '/api/posts/' + post._id + '/comments/' + comment._id,
          a
        );
        assert.equal(
          (await api('PUT', '/api/posts/' + post._id + '/save', b, {})).message,
          'Post saved'
        );
        assert.ok(
          (await User.findById(b.id)).savedPosts.some(
            (x) => String(x) === post._id
          )
        );
        assert.equal(
          (await api('PUT', '/api/posts/' + post._id + '/save', b, {})).message,
          'Post unsaved'
        );
        await api('PUT', '/api/posts/' + post._id + '/save', b, {});
        assert.equal(
          (await api('PUT', '/api/posts/' + post._id + '/share', b, {})).shares,
          1
        );
        await api('DELETE', '/api/posts/' + post._id, a);
        assert.ok(
          !(await User.findById(b.id)).savedPosts.some(
            (x) => String(x) === post._id
          )
        );
      }
    );
    let sa, sb, sc;
    await check(
      'Socket.IO rejects unauthenticated clients and unauthorized rooms',
      async () => {
        await assert.rejects(
          connect(null),
          (error) => error.data?.status === 401
        );
        [sa, sb, sc] = await Promise.all([connect(a), connect(b), connect(c)]);
        const shortToken = require('jsonwebtoken').sign(
          { userId: b.id, tokenVersion: 0 },
          process.env.JWT_SECRET,
          { expiresIn: 5 }
        );
        const shortSocket = await connect({ token: shortToken });
        await disconnected(shortSocket);
        assert.equal(shortSocket.connected, false);
        const forbidden = await ack(
          sc,
          'joinRoom',
          'room_between_' + a.id + '_' + b.id
        );
        assert.equal(forbidden.status, 403);
        assert.equal(
          (await ack(sa, 'joinRoom', { recipientId: b.id })).ok,
          true
        );
      }
    );
    await check(
      'real Socket.IO delivery persists with server-derived sender and private history',
      async () => {
        let outsiders = 0;
        sc.on('message', () => outsiders++);
        const received = new Promise((resolve, reject) => {
          const timer = setTimeout(
            () => reject(new Error('Message delivery timed out')),
            10000
          );
          sb.once('message', (message) => {
            clearTimeout(timer);
            resolve(message);
          });
        });
        const result = await ack(sa, 'sendMessage', {
          sender: c.id,
          recipient: b.id,
          message: marker + ' direct',
          room: 'other-room',
        });
        assert.equal(result.ok, true);
        assert.equal(result.message.sender, a.id);
        const delivered = await received;
        assert.equal(delivered.sender, a.id);
        const history = await api(
          'GET',
          '/api/chat/messages?recipientId=' + a.id,
          b
        );
        assert.ok(
          history.some(
            (row) => row._id === result.message._id && row.sender._id === a.id
          )
        );
        const other = await api(
          'GET',
          '/api/chat/messages?recipientId=' + b.id + '&userId=' + a.id,
          c
        );
        assert.ok(!other.some((row) => row._id === result.message._id));
        const reply = await api(
          'POST',
          '/api/chat/messages',
          b,
          { sender: c.id, recipient: a.id, message: marker + ' reply' },
          201
        );
        assert.equal(reply.sender, b.id);
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.equal(outsiders, 0);
        assert.equal(
          (
            await ack(sa, 'sendMessage', {
              recipient: 'invalid',
              message: 'Denied',
            })
          ).status,
          400
        );
      }
    );
    await check(
      'session deletion preserves readable notifications and hides the session',
      async () => {
        await api('DELETE', '/api/sessions/' + session._id, a);
        await api('GET', '/api/sessions/' + session._id, b, undefined, 404);
        await api('GET', '/api/interests/notifications', b);
        const list = await api('GET', '/api/sessions?subject=' + marker, b);
        assert.ok(!list.sessions.some((x) => x._id === session._id));
      }
    );
    if (options.realStorage !== false)
      await check(
        'actual profile image storage, private access, replacement and removal',
        async () => {
          const bytes = Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jwZkAAAAASUVORK5CYII=',
            'base64'
          );
          const picture = () => {
            const form = new FormData();
            form.set(
              'profilePic',
              new Blob([bytes], { type: 'image/png' }),
              'avatar.png'
            );
            form.set('bio', 'Live photo check');
            return form;
          };
          const first = await api('PUT', '/api/profile', a, picture());
          assert.ok(first.result.profilePic);
          assert.ok(!first.result.profileFile);
          assert.ok(!first.result.password);
          const signed = await api(
            'GET',
            '/api/profile/' + a.id + '/picture',
            b
          );
          const image = await fetch(signed.url);
          assert.equal(image.status, 200);
          assert.ok(Buffer.from(await image.arrayBuffer()).equals(bytes));
          const unsigned = new URL(signed.url);
          unsigned.search = '';
          assert.ok([401, 403, 404].includes((await fetch(unsigned)).status));
          await api('PUT', '/api/profile', a, picture());
          assert.ok([403, 404].includes((await fetch(signed.url)).status));
          await api('PUT', '/api/profile', a, { profilePic: null });
          await api(
            'GET',
            '/api/profile/' + a.id + '/picture',
            b,
            undefined,
            404
          );
        }
      );
    await check(
      'password reset validation, one-use reset and old-token revocation',
      async () => {
        const reset =
          randomUUID().replaceAll('-', '') + randomUUID().replaceAll('-', '');
        await User.updateOne(
          { _id: c.id },
          {
            $set: {
              resetPasswordToken: require('crypto')
                .createHash('sha256')
                .update(reset)
                .digest('hex'),
              resetPasswordExpires: new Date(Date.now() + 60000),
            },
          }
        );
        await api(
          'POST',
          '/api/users/reset-password/' + reset,
          null,
          { password: 'short', confirmPassword: 'short' },
          400
        );
        const password = randomUUID() + '!Aa1';
        await Promise.all([
          api('POST', '/api/users/reset-password/' + reset, null, {
            password,
            confirmPassword: password,
          }),
          disconnected(sc),
        ]);
        await api('POST', '/api/posts', c, { content: 'Denied' }, 401);
        const login = await api('POST', '/api/users/login', null, {
          email: c.email,
          password,
        });
        c.token = login.token;
        await api('GET', '/api/interests/notifications', c);
        await api(
          'POST',
          '/api/users/reset-password/' + reset,
          null,
          { password, confirmPassword: password },
          400
        );
      }
    );
    await check(
      'logout revokes HTTP and already-connected Socket.IO access',
      async () => {
        await Promise.all([
          api('POST', '/api/users/signout', a, {}, 202),
          disconnected(sa),
        ]);
        await api('POST', '/api/posts', a, { content: 'Denied' }, 401);
        assert.equal(sa.connected, false);
        await assert.rejects(connect(a), (error) => error.data?.status === 401);
      }
    );
    log('PASS: ' + checks + ' connected backend workflow checks completed');
  } catch (error) {
    failure = error;
    log('Backend check failed', {
      phase,
      type: error.name,
      message: ['AssertionError', 'TypeError'].includes(error.name)
        ? error.message
        : undefined,
      location: error.stack
        ?.split('\n')
        .find((line) => line.includes('backend-live-check.js'))
        ?.trim(),
    });
  } finally {
    for (const socket of sockets) socket.disconnect();
    try {
      if (mongoose.connection.readyState === 1) {
        const ids = accounts.map((who) => who.id);
        const profiles = await User.find({ _id: { $in: ids } }).select(
          'profileFile +profilePendingDeleteKeys'
        );
        for (const profile of profiles)
          for (const key of new Set(
            [
              profile.profileFile?.objectKey,
              ...(profile.profilePendingDeleteKeys || []),
            ].filter(Boolean)
          ))
            await require('../src/services/storageService').remove(key);
        await Interest.deleteMany({ session: { $in: sessions } });
        await StudySession.deleteMany({ _id: { $in: sessions } });
        await BuddyGroup.deleteMany({ _id: { $in: groups } });
        await Post.deleteMany({ _id: { $in: posts } });
        await Message.deleteMany({
          sender: { $in: ids },
          recipient: { $in: ids },
        });
        await Blacklist.deleteMany({ userId: { $in: ids } });
        await User.deleteMany({ _id: { $in: ids } });
        log(
          "PASS: only this run's test accounts, groups, sessions, interests, posts, messages and blacklist records removed"
        );
      }
    } catch (error) {
      failure ||= error;
      log('Scoped test cleanup needs recovery', {
        accountIds: accounts.map((row) => row.id),
        sessionIds: sessions,
        groupIds: groups,
        postIds: posts,
      });
    } finally {
      if (owned) await new Promise((resolve) => owned.io.close(resolve));
      await mongoose.disconnect();
    }
  }
  if (failure) throw failure;
  return { checks };
}
module.exports = run;
if (require.main === module)
  run({ ephemeral: process.argv.includes('--isolated-server') }).catch(() => {
    process.exitCode = 1;
  });
