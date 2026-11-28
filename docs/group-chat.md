# Group chat

Each existing BuddyGroup now has a shared text conversation. It does not need
Agora or a separate external service: messages use the existing authenticated
Socket.IO server and MongoDB Message collection. Existing direct messages and
their API/event contracts are preserved.

## User flow

1. Register/login normally and supply the application JWT on HTTP requests and
   as Socket.IO `auth.token`.
2. Create a group using `POST /api/buddies/groups`, for example
   `{ "name": "Biology revision", "privacy": "private" }`. Only the authenticated
   creator is initially added; caller-supplied member/creator fields are ignored.
3. Find registered users through the existing buddy search. The backend has no
   separate mutual-friend relationship requirement for adding/inviting users.
4. As owner, add an existing user directly with
   `POST /api/buddies/groups/:groupId/members`, body `{ "userId": "..." }`, or invite
   them with `POST /api/buddies/groups/:groupId/invitations`, same body.
5. Invited users fetch `GET /api/buddies/groups/invitations`, then POST to
   `/api/buddies/groups/:groupId/invitations/accept` or `/decline` with an empty
   JSON body. Only that authenticated invitee can accept/decline their invitation.
   Invitations are stored in-app; this operation sends no email or push alert.
6. Members find their groups with `GET /api/buddies/groups/mine` and can send or
   read group messages. Invitees have no chat access before joining.

The original private invitation-link and owner-approved join-request routes
continue to work. `POST /api/buddies/groups/:groupId/invite` returns the private
link token to the owner. Body `{ "rotate": true }` invalidates the old token.
The client builds the shareable app link when Flutter is implemented.

## HTTP messages

All requests require `Authorization: Bearer <application JWT>`.

| Method | Path | Body / result |
| --- | --- | --- |
| POST | `/api/chat/groups/:groupId/messages` | `{ "message": "Hello everyone" }`; returns 201 and persisted message |
| GET | `/api/chat/groups/:groupId/messages?page=1&limit=20` | Returns a chronological page of the newest messages, including sender name/avatar metadata |

Page defaults to 1, limit to 20, maximum limit 100. A message has `sender`,
`group`, `message`, timestamps and `_id`; group messages have no direct
`recipient`. Text is required, trimmed and limited to 5,000 characters. The
backend derives the sender from authentication and the group from the route.
Flutter must display messages as text, not executable HTML.

## Socket.IO messages

Connect with `io(backendUrl, { auth: { token: applicationJwt } })`. No arbitrary
group-room join is needed; the server sends events to current members' user
rooms. Each socket action rechecks authentication, including revocation.

```js
socket.on('groupMessage', message => {
  // Update the conversation matching message.group.
  // Deduplicate by message._id if also processing the send acknowledgement.
});
socket.emit('sendGroupMessage', {
  groupId,
  message: 'Hello everyone',
}, acknowledgement => {
  // Success: { ok: true, message: persistedMessage }
  // Failure: { ok: false, status, message: safeError }
});
```

HTTP sending also broadcasts `groupMessage`. Online members receive the event
on all their authenticated devices; offline members retrieve saved history
after reconnecting. Reconnect does not replay socket events automatically.
Members joining later can read prior group history. There are no read receipts,
typing indicators, attachments or push notifications in this implementation.

## Leaving, removal and deletion

| Action | Endpoint |
| --- | --- |
| Member leaves | `POST /api/buddies/groups/:groupId/leave` |
| Owner removes a member | `DELETE /api/buddies/groups/:groupId/members/:userId` |
| Owner deletes group | `DELETE /api/buddies/groups/:groupId` |

Only current members can access chat, including in public groups. Public-group
discovery is not permission to read messages; users must explicitly join first.
Removed/left members lose future delivery, sending and server history access.
Previously downloaded messages cannot be erased from a user's device. Leaving
or removal rotates the private invite token; the owner can share its new value.
Public groups remain open for users to join again through the normal join route.

The owner cannot leave or be removed; ownership transfer is not implemented.
An owner may delete the group after removing associated active sessions. Group
deletion removes that group's messages in the same MongoDB transaction. Direct
messages and other groups' messages are unaffected. Group sends also use a
transaction touching membership, so deletion/membership writes conflict safely
with concurrent sends. Atlas/replica-set MongoDB is required, as elsewhere in
this backend. Broadcasts read current membership instead of trusting cached
socket group-room membership.

Schema changes are additive. Existing messages retain their recipients.
New messages require exactly one group or recipient. A compound group/history
index is added without dropping existing indexes.

## Verification

`npm run chat:test-live` runs actual loopback HTTP and Socket.IO clients against
configured Atlas, using only generated test users/groups/messages. It checks
creation, direct adding, invitation accept/decline and privacy, member lists,
group delivery, spoofed identities, private history, pagination, removal and
leave with already-connected sockets, stale private links, public-group chat
privacy and transactional group/message deletion. Its own fixtures are removed.
It does not send emails, join Agora, or modify personal accounts.

`tests/group-chat.test.js` runs the same workflows with a real temporary MongoDB
replica set; HTTP and Socket.IO are not mocked. Flutter screens and deployed
multi-device acceptance remain future integration work.
