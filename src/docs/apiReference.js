// Request/response guidance reviewed against controllers. Paths come from routers.
const entries = {};
function add(prefix, rows) {
  for (const [method, path, summary, request, response, access = 'Bearer JWT'] of rows) {
    const full = prefix + (path === '/' ? '' : path);
    entries[method + ' ' + full] = { summary, request, response, access };
  }
}
add('/api/users', [
  ['POST', '/register', 'Create a student account.', '{ "name": "Student", "username": "student_name", "email": "student@example.com", "password": "choose-a-private-password" }', '201: { message, user: { id, username, email, name }, token }', 'Public'],
  ['POST', '/login', 'Sign in with email and password.', '{ "email": "student@example.com", "password": "your-password" }', '200: { message, user: { id, username, email }, token }', 'Public'],
  ['POST', '/forgot-password', 'Request a one-hour password-reset email. Does not change the password.', '{ "email": "student@example.com" }', '200: generic message; 503 if sending fails. No token is returned.', 'Public'],
  ['POST', '/reset-password/:token', 'Use the emailed reset token once and revoke prior login tokens.', '{ "password": "new-private-password", "confirmPassword": "new-private-password" }', '200: { message }; 400 for invalid/expired token or password.', 'Public'],
  ['POST', '/signout', 'Revoke this JWT and disconnect its active sockets.', '{}', '202: { message }'],
]);
add('/api/auth', [
  ['POST', '/google-login', 'Verify a Google ID token, create an account or sign in by its permanent Google identity.', '{ "token": "<Google ID token issued for the server/web client ID>" }', '200: { result, token }; 409 with code GOOGLE_LINK_REQUIRED for an existing unlinked email account.', 'Public'],
  ['POST', '/google-link', 'Link Google to the signed-in account. Verified Google email must match; existing Google identity cannot be replaced.', '{ "token": "<Google ID token>" }', '200: { result, token }; 409 for conflicting identity/email.'],
]);
add('/api/profile', [
  ['GET', '/', 'Read your profile, with fresh signed picture access when applicable.', 'No body.', '200: { result: profile }'],
  ['PUT', '/', 'Update your profile or replace/remove your picture.', 'JSON editable fields: name, major, year, bio, location, language, school, institution, gender, academicLevel, interests[], subjects[]. For an image: multipart/form-data field profilePic. JSON { "profilePic": null } removes the image.', '200: { message, result }; signed image URL is temporary.'],
  ['GET', '/:userId/picture', 'Get temporary access to a stored profile image.', 'No body; userId is a MongoDB user ID.', '200: { url, expiresIn }; 404 if no uploaded picture exists.'],
]);
const page = 'Query: page=1&limit=20; maximum limit 100.';
add('/api/buddies', [
  ['POST', '/groups', 'Create a group; the authenticated creator is its initial member.', '{ "name": "Biology revision", "privacy": "private", "description": "Optional", "tags": ["biology"] }', '201: group. privacy is public or private; default public.'],
  ['GET', '/groups', 'Discover groups without exposing membership, invitations or pending requests.', page + ' Optional privacy=public|private.', '200: group[]'],
  ['GET', '/groups/mine', 'List groups you currently belong to.', page, '200: group[]'],
  ['GET', '/groups/invitations', 'List your pending user invitations.', page, '200: group[] with creator metadata; no private invite token.'],
  ['GET', '/groups/:groupId', 'Read group details; private groups require membership.', 'No body.', '200: group. Only the owner sees invitationLink and pending requests/invitations.'],
  ['PUT', '/groups/:groupId', 'Edit group metadata.', 'JSON: any of name, description, privacy, tags[].', '200: group.', 'Bearer JWT; group owner'],
  ['DELETE', '/groups/:groupId', 'Delete a group and its group messages.', 'No body. Associated undeleted study sessions must be deleted first.', '200: { message }; 409 when sessions remain.', 'Bearer JWT; group owner'],
  ['POST', '/groups/:groupId/members', 'Add a registered user directly.', '{ "userId": "<user ID>" }', '200: { message }', 'Bearer JWT; group owner'],
  ['DELETE', '/groups/:groupId/members/:userId', 'Remove a member; they lose future chat/history access. Rotates the private invite token.', 'No body. The creator cannot be removed.', '200: { message }', 'Bearer JWT; group owner'],
  ['POST', '/groups/:groupId/leave', 'Leave a group and lose chat access. Rotates the private invite token.', '{}; the owner must delete the group instead of leaving.', '200: { message }', 'Bearer JWT; group member'],
  ['POST', '/groups/:groupId/invitations', 'Invite a registered user inside the app. Sends no email/push notification.', '{ "userId": "<user ID>" }', '200: { message }', 'Bearer JWT; group owner'],
  ['POST', '/groups/:groupId/invitations/accept', 'Accept your invitation and become a member.', '{}', '200: { message }', 'Bearer JWT; invited user'],
  ['POST', '/groups/:groupId/invitations/decline', 'Decline your invitation.', '{}', '200: { message }', 'Bearer JWT; invited user'],
  ['POST', '/groups/:groupId/join', 'Join a public group or redeem a private invitation token.', '{} for public groups; { "invitationLink": "<private invite token>" } for private groups.', '200: { message, group }'],
  ['POST', '/groups/:groupId/invite', 'Get the private group invitation token; optionally invalidate its old value.', '{} or { "rotate": true }. This returns a token, not a complete app URL.', '200: { invitationLink }', 'Bearer JWT; private group owner'],
  ['POST', '/groups/:groupId/request', 'Ask to join a group.', '{ "message": "Optional introduction" }', '200: { message }'],
  ['GET', '/groups/:groupId/requests', 'Read pending group join requests.', 'No body.', '200: request[]', 'Bearer JWT; group owner'],
  ['POST', '/groups/:groupId/approve', 'Approve a pending group join request.', '{ "userId": "<requesting user ID>" }', '200: { message }', 'Bearer JWT; group owner'],
  ['POST', '/groups/:groupId/decline', 'Decline a pending group join request.', '{ "userId": "<requesting user ID>" }', '200: { message }', 'Bearer JWT; group owner'],
  ['GET', '/popular', 'Find students ranked by hosted session count.', page, '200: buddy[]'],
  ['GET', '/my', 'Find study buddies from accepted study-session participation.', page, '200: user summaries[]; this is not a separate mutual-friend request system.'],
  ['GET', '/search', 'Search students by name or subject.', 'Query: query=biology; ' + page, '200: user summaries[]'],
  ['GET', '/requests', 'Read pending interests in sessions you host.', page, '200: request[]'],
  ['GET', '/:userId', 'Read a public buddy profile and visible hosted sessions.', page, '200: { user, sessions }'],
]);
add('/api/chat', [
  ['GET', '/conversations', 'List only your direct-message conversations, most recent first. Group messages are excluded.', 'Query: page, limit. No body.', '200: [{ _id: peerId, peer: { _id, name, username }, lastMessage: { _id, sender, recipient, message, timestamp } }]. Deleted peers are omitted. No unread or read-receipt state is provided.'],
  ['GET', '/messages', 'Read your private conversation with a user.', 'Required query: recipientId=<user ID>. ' + page, '200: message[]; chronological within a newest-first page.'],
  ['POST', '/messages', 'Persist a direct message and broadcast it to the sender/recipient.', '{ "recipientId": "<other user ID>", "message": "Hello" }', '201: message with sender, recipient, message, _id and timestamps.'],
  ['GET', '/groups/:groupId/messages', 'Read shared group history, including messages before you joined.', page, '200: message[] with sender metadata.', 'Bearer JWT; current group member'],
  ['POST', '/groups/:groupId/messages', 'Persist and broadcast a group text message.', '{ "message": "Hello everyone" }', '201: message with sender and group, without a direct recipient.', 'Bearer JWT; current group member'],
]);
for (const category of ['articles', 'documents', 'videos']) {
  const path = '/' + category;
  const article = category === 'articles';
  const fields = article ? '{ "title": "Algebra notes", "content": "Study content", "subject": "Math", "tags": ["algebra"] }'
    : 'multipart/form-data: title (required), subject (optional), ' + (category === 'documents' ? 'fileUrl (binary document)' : 'videoFile (binary video), duration (optional string; not verified)');
  add('/api/resources', [
    ['GET', path, 'List ' + category + ' metadata.', page, '200: { data: resource[], pagination: { page, limit, total } }'],
    ['POST', path, 'Create ' + (article ? 'an article.' : 'a privately stored file resource.'), fields, '201: { data: resource }'],
    ['GET', path + '/:id', 'Read resource metadata.', 'No body.', '200: { data: resource }; file metadata does not grant permanent public access.'],
    ['PUT', path + '/:id', 'Update editable fields' + (article ? '.' : ' or replace the uploaded file.'), article ? 'JSON: any of title, content, subject, tags[].' : fields + '. JSON metadata-only updates are also supported.', '200: { data: resource }', 'Bearer JWT; resource creator'],
    ['DELETE', path + '/:id', 'Delete the resource and its stored file if any.', 'No body. Retry this DELETE if storage cleanup fails.', '200: { message }', 'Bearer JWT; resource creator'],
  ]);
  if (!article) add('/api/resources', [['GET', path + '/:id/access', 'Get temporary signed access to the private file.', 'No body.', '200: { data: { ...resourceMetadata, url, expiresIn } }. Documents download as attachments; videos support inline playback.']]);
}
add('/api/resources', [['GET', '/search', 'Search across article, document and video metadata/content.', 'Required query: query=algebra. ' + page, '200: { data: resource[], pagination: { page, limit, total } }; each result has its category.']]);
const sessionFilters = 'Query filters: subject, courseCode, creator, sessionType, status, search, startDate, endDate, location, minDuration, maxDuration, hasSpots=true|false, sortBy=dateTime|createdAt|duration|title, sortOrder=asc|desc. ' + page;
const sessionResponse = '200: { sessions, totalPages, currentPage, totalResults }';
const sessionBody = '{ "title": "Revision", "description": "Practice together", "subject": "Biology", "courseCode": "BIO101", "dateTime": "2030-01-15T10:00:00Z", "duration": 60, "maxParticipants": 5 }';
add('/api/sessions', [
  ['POST', '/', 'Create a study session; dateTime must be in the future.', sessionBody, '201: session. duration is minutes; creator and initial participant count come from the server.'],
  ['GET', '/', 'List visible study sessions.', sessionFilters, sessionResponse],
  ['GET', '/:id', 'Read a visible session; private-group sessions require group access.', 'No body.', '200: session; only its creator sees interested-user identities.'],
  ['PUT', '/:id', 'Update supported session metadata and type-specific fields.', 'JSON partial fields from creation, plus topics[], groupDetails and supported type fields. sessionType/creator cannot be changed.', '200: session.', 'Bearer JWT; session creator'],
  ['DELETE', '/:id', 'Cancel and hide a session while preserving interest notifications.', 'No body.', '200: { message }', 'Bearer JWT; session creator'],
  ['GET', '/upcoming/hour', 'Read your hosted/accepted active sessions scheduled in the next hour.', 'No body.', '200: { sessions }'],
  ['GET', '/user/interests', 'List visible sessions in your non-cancelled interests.', 'No body.', '200: session[]'],
  ['GET', '/groups/:groupId/next', 'Get the next upcoming active session for a group.', 'No body; private group access enforced.', '200: session; 404 if none.'],
  ['GET', '/groups/:groupId/upcoming', 'List upcoming active sessions for a group.', 'No body; private group access enforced.', '200: session[]; bounded to 100.'],
  ['GET', '/sessions/:sessionId/agora-token', 'Issue a one-hour token for an active study-session call.', 'No body. The repeated /sessions/sessions/ path is intentional compatibility behavior.', '200: { token, appId, channelName, userAccount, uid, expiresIn }. Use the returned string userAccount, not a numeric conversion.', 'Bearer JWT; creator or accepted session participant'],
  ['PUT', '/sessions/:sessionId/topics', 'Replace session topics.', '{ "topics": [{ "name": "Cell biology", "description": "Optional" }] }', '200: session.', 'Bearer JWT; session creator'],
  ['PUT', '/sessions/:sessionId/group-details', 'Update session group details.', '{ "groupDetails": { "language": "English", "courseStudied": "Biology" } }', '200: session.', 'Bearer JWT; session creator'],
  ['GET', '/search/:query', 'Search visible sessions using MongoDB text search.', 'Path query is the search text; other session filters are supported.', sessionResponse],
]);
for (const [path, note] of [
  ['/filter/subject/:subject', 'Path subject supplies subject.'],
  ['/filter/course/:courseCode', 'Path courseCode supplies courseCode.'],
  ['/filter/type/:sessionType', 'Path sessionType supplies the discriminator.'],
  ['/filter/status/:status', 'Path status supplies active, completed or cancelled.'],
  ['/filter/date-range', 'Both startDate and endDate query parameters are required.'],
]) add('/api/sessions', [['GET', path, 'Filter visible study sessions.', note + ' ' + sessionFilters, sessionResponse]]);
const interestRows = [
  ['POST', '/:sessionId', 'Express interest in a visible session.', '{ "message": "Optional introduction", "studyPreferences": { "preferredFormat": "virtual" } }', '201: interest; duplicate active interests are rejected.'],
  ['PUT', '/:sessionId/users/:userId', 'Update an interest in a session you host.', '{ "status": "accepted", "message": "Optional response" }', '200: updated interest. Supported statuses: pending, accepted, rejected; approval checks capacity. Use DELETE to cancel your own interest.', 'Bearer JWT; session creator'],
  ['GET', '/:sessionId/all', 'List interests in a session you host.', page + ' Optional status=pending|accepted|rejected|cancelled.', '200: { interests, totalPages, currentPage, totalResults }', 'Bearer JWT; session creator'],
];
add('/api/interests', [
  ...interestRows,
  ['GET', '/user', 'List your session interests.', page + ' Optional status filter.', '200: { interests, totalPages, currentPage, totalResults }; inaccessible/deleted sessions populate as null, and session participant lists are excluded.'],
  ['DELETE', '/:sessionId', 'Cancel your own interest and release an accepted place.', '{}', '200: { message }'],
  ['GET', '/notifications', 'Read your stored interest/session notifications; private-group updates require current membership.', page + ' Optional unreadOnly=true|false.', '200: { notifications, totalPages, currentPage, totalResults, unreadCount }'],
  ['PUT', '/notifications/read', 'Mark your own notifications as read.', '{ "notificationIds": ["<notification ID>"] }', '200: { message, updatedCount }; maximum 100 IDs.'],
]);
add('/api/sessions', [
  [interestRows[0][0], '/:sessionId/interest', ...interestRows[0].slice(2)],
  [interestRows[1][0], '/:sessionId/interest/:userId', ...interestRows[1].slice(2)],
  [interestRows[2][0], '/:sessionId/interests', ...interestRows[2].slice(2)],
]);
add('/api/search', [
  ['GET', '/advanced', 'Search visible study sessions; active status is the default.', sessionFilters, sessionResponse],
  ['GET', '/text', 'Search visible sessions using MongoDB text indexes.', 'Required query: query=biology. ' + page, '200: { results, totalPages, currentPage, totalResults }'],
  ['GET', '/subject/:subject', 'Search by subject.', sessionFilters, sessionResponse],
  ['GET', '/course/:courseCode', 'Search by course code.', sessionFilters, sessionResponse],
  ['GET', '/date-range', 'Search within a date range.', 'Required queries: startDate and endDate (ISO dates). ' + page, sessionResponse],
  ['GET', '/available-spots', 'Find active visible sessions with free places.', sessionFilters + ' Defaults: status=active and hasSpots=true.', sessionResponse],
]);
add('/api/posts', [
  ['GET', '/', 'Read public posts.', page, '200: post[]', 'Public'],
  ['GET', '/:id', 'Read one public post.', 'No body.', '200: post.', 'Public'],
  ['POST', '/', 'Create a text post.', '{ "content": "Looking for a study buddy" }', '201: post.'],
  ['PUT', '/:id', 'Edit your post.', '{ "content": "Updated content" }', '200: post.', 'Bearer JWT; post creator'],
  ['DELETE', '/:id', 'Delete your post and clear saved references.', 'No body.', '200: { message }', 'Bearer JWT; post creator'],
  ['PUT', '/:id/like', 'Toggle your like.', '{}', '200: { message, likes }'],
  ['POST', '/:id/comments', 'Add a comment.', '{ "text": "I can join" }', '201: comment.'],
  ['DELETE', '/:post_id/comments/:comment_id', 'Delete a comment.', 'No body.', '200: { message }', 'Bearer JWT; comment or post creator'],
  ['PUT', '/:id/save', 'Toggle saving the post on your account.', '{}', '200: { message }'],
  ['PUT', '/:id/share', 'Increment the share count; this does not deliver a message to another app.', '{}', '200: { message, shares }'],
]);

function registeredRoutes(registry) {
  return registry.flatMap(([section, prefix, router]) => router.stack.filter(layer => layer.route).flatMap(layer =>
    Object.keys(layer.route.methods).filter(method => layer.route.methods[method]).map(method => ({
      section, method: method.toUpperCase(), path: prefix + (layer.route.path === '/' ? '' : layer.route.path),
    }))));
}
function buildReference(registry) {
  const rows = registeredRoutes(registry).map(route => ({ ...route, ...entries[route.method + ' ' + route.path] }));
  return registry.map(([name]) => ({ name, routes: rows.filter(route => route.section === name) }));
}
module.exports = { entries, registeredRoutes, buildReference };
