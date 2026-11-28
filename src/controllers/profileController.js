const User = require('../models/User');
const storage = require('../services/storageService');
const { wrap, fail, id, string } = require('../utils/apiHelpers');
async function clean(user) {
  const pending = [];
  for (const key of user.profilePendingDeleteKeys || []) {
    try {
      await storage.remove(key);
    } catch (_) {
      pending.push(key);
    }
  }
  user.profilePendingDeleteKeys = pending;
  await user.save();
  if (pending.length)
    throw fail(
      502,
      'Profile saved; old picture cleanup pending. Retry a profile update.'
    );
}
async function result(user) {
  const value = user.toObject({ virtuals: true });
  for (const name of [
    'password',
    'resetPasswordToken',
    'resetPasswordExpires',
    'profileFile',
    'profilePendingDeleteKeys',
  ])
    delete value[name];
  if (user.profileFile?.objectKey) {
    value.profilePictureAccessPath = '/api/profile/' + user.id + '/picture';
    value.profilePic = (
      await storage.signedUrl(user.profileFile, 'profiles')
    ).url;
  }
  return value;
}
exports.getProfile = wrap(async (req, res) => {
  const user = await User.findById(req.user.id);
  res.set('Cache-Control', 'no-store').json({ result: await result(user) });
});
exports.picture = wrap(async (req, res) => {
  const user = await User.findById(id(req.params.userId, 'user ID')).select(
    'profileFile'
  );
  if (!user) throw fail(404, 'User not found');
  if (!user.profileFile?.objectKey)
    throw fail(404, 'Profile picture not found');
  res
    .set('Cache-Control', 'no-store')
    .json(await storage.signedUrl(user.profileFile, 'profiles'));
});
exports.editProfile = wrap(async (req, res) => {
  let uploaded;
  try {
    const user = await User.findById(req.user.id).select(
      '+profilePendingDeleteKeys'
    );
    if (!user) throw fail(401, 'User no longer exists');
    if (user.profilePendingDeleteKeys.length) await clean(user);
    const fields = {};
    for (const name of [
      'name',
      'major',
      'year',
      'bio',
      'location',
      'language',
      'school',
      'institution',
    ]) {
      if (req.body[name] !== undefined)
        fields[name] = string(
          req.body[name],
          name,
          name === 'bio' ? 5000 : 200,
          name === 'name'
        );
    }
    if (req.body.gender !== undefined) {
      if (!['boy', 'girl'].includes(req.body.gender))
        throw fail(400, 'Invalid gender');
      fields.gender = req.body.gender;
    }
    if (req.body.academicLevel !== undefined) {
      if (
        !['undergraduate', 'graduate', 'phd', 'professional'].includes(
          req.body.academicLevel
        )
      )
        throw fail(400, 'Invalid academicLevel');
      fields.academicLevel = req.body.academicLevel;
    }
    for (const name of ['interests', 'subjects'])
      if (req.body[name] !== undefined) {
        if (!Array.isArray(req.body[name]) || req.body[name].length > 50)
          throw fail(400, 'Invalid ' + name);
        fields[name] = req.body[name].map((value) => string(value, name, 200));
      }
    const removing = req.body.profilePic === null || req.body.profilePic === '';
    if (!Object.keys(fields).length && !req.file && !removing)
      throw fail(400, 'Supply editable profile fields or a picture');
    const oldKey = user.profileFile?.objectKey;
    if (req.file) uploaded = await storage.upload(req.file, 'profiles');
    Object.assign(user, fields);
    if (uploaded) {
      user.profileFile = uploaded;
      user.profilePic = '/api/profile/' + user.id + '/picture';
    } else if (removing) {
      user.profileFile = undefined;
      user.profilePic = undefined;
    }
    if (oldKey && (uploaded || removing))
      user.profilePendingDeleteKeys.push(oldKey);
    try {
      await user.save();
    } catch (error) {
      if (uploaded) {
        let active;
        try {
          active = await User.exists({
            'profileFile.objectKey': uploaded.objectKey,
          });
        } catch (_) {
          throw fail(
            503,
            'Profile update outcome unknown; reload before retrying'
          );
        }
        if (!active) {
          try {
            await storage.remove(uploaded.objectKey);
          } catch (_) {
            console.warn('Profile rollback cleanup needed', {
              objectKey: uploaded.objectKey,
            });
          }
        }
      }
      throw error;
    }
    if (user.profilePendingDeleteKeys.length) await clean(user);
    res
      .set('Cache-Control', 'no-store')
      .json({
        message: 'Profile updated successfully',
        result: await result(user),
      });
  } finally {
    if (req.cleanupUpload) await req.cleanupUpload();
  }
});
