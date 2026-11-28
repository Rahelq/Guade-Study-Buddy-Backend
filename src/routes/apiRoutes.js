// Shared by the server and API reference so mount prefixes cannot drift.
module.exports = [
  ['Accounts', '/api/users', require('./userRoutes')],
  ['Google sign-in', '/api/auth', require('./googleAuthRoutes')],
  ['Profile', '/api/profile', require('./profileRoutes')],
  ['Study groups and buddies', '/api/buddies', require('./buddyRoutes')],
  ['Text chat', '/api/chat', require('./chatRoutes')],
  ['Resources', '/api/resources', require('./resourceRoutes')],
  ['Study sessions and calls', '/api/sessions', require('./studySessionRoutes')],
  ['Interests and notifications', '/api/interests', require('./interestRoutes')],
  ['Session search', '/api/search', require('./searchRoutes')],
  ['Posts', '/api/posts', require('./postRoutes')],
];
