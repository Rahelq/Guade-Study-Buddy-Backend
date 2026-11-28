const mongoose = require('mongoose');
const StudySession = require('../models/StudySession');
const BuddyGroup = require('../models/BuddyGroup');
const Interest = require('../models/Interest');
const { fail, id, string, owner } = require('../utils/apiHelpers');
async function visibility(userId) {
  const hidden = await BuddyGroup.find({
    privacy: 'private',
    members: { $ne: userId },
  }).select('_id');
  return { deletedAt: null, group: { $nin: hidden.map((row) => row._id) } };
}
async function accessible(session, userId, transaction) {
  if (!session || session.deletedAt) throw fail(404, 'Session not found');
  if (session.group) {
    const query = BuddyGroup.findById(session.group);
    if (transaction) query.session(transaction);
    const group = await query;
    if (!group) throw fail(409, 'Associated group no longer exists');
    if (
      group.privacy === 'private' &&
      !group.members.some((value) => String(value) === userId)
    )
      throw fail(403, 'Private group membership required');
  }
}
async function load(sessionId, userId, transaction) {
  const query = StudySession.findById(id(sessionId, 'session ID'));
  if (transaction) query.session(transaction);
  const session = await query;
  await accessible(session, userId, transaction);
  return session;
}
function positive(value, name, max) {
  if (
    (typeof value !== 'number' && typeof value !== 'string') ||
    !Number.isInteger(Number(value)) ||
    Number(value) < 1 ||
    Number(value) > max
  )
    throw fail(400, 'Invalid ' + name);
  return Number(value);
}
function fields(body, creating = false) {
  const result = {};
  for (const [name, max] of [
    ['title', 200],
    ['description', 10000],
    ['subject', 200],
    ['courseCode', 100],
  ]) {
    if (creating || body[name] !== undefined)
      result[name] = string(body[name], name, max);
  }
  if (creating || body.dateTime !== undefined) {
    if (
      typeof body.dateTime !== 'string' ||
      !Number.isFinite(Date.parse(body.dateTime))
    )
      throw fail(400, 'Invalid dateTime');
    const date = new Date(body.dateTime);
    if (date <= new Date()) throw fail(400, 'dateTime must be in the future');
    result.dateTime = date;
  }
  if (creating || body.duration !== undefined)
    result.duration = positive(body.duration, 'duration', 1440);
  if (body.maxParticipants !== undefined)
    result.maxParticipants = positive(
      body.maxParticipants,
      'maxParticipants',
      100
    );
  if (body.location !== undefined)
    result.location = string(body.location, 'location', 200, false);
  if (body.status !== undefined) {
    if (!['active', 'completed', 'cancelled'].includes(body.status))
      throw fail(400, 'Invalid session status');
    result.status = body.status;
  }
  if (body.tags !== undefined) {
    if (!Array.isArray(body.tags) || body.tags.length > 20)
      throw fail(400, 'Invalid tags');
    result.tags = body.tags.map((value) => string(value, 'tag', 50));
  }
  if (body.topics !== undefined) {
    if (!Array.isArray(body.topics) || body.topics.length > 50)
      throw fail(400, 'Invalid topics');
    result.topics = body.topics.map((topic) => ({
      name: string(topic?.name, 'topic name', 200),
      ...(topic.description === undefined
        ? {}
        : {
            description: string(
              topic.description,
              'topic description',
              2000,
              false
            ),
          }),
    }));
  }
  if (body.groupDetails !== undefined) {
    if (
      !body.groupDetails ||
      typeof body.groupDetails !== 'object' ||
      Array.isArray(body.groupDetails)
    )
      throw fail(400, 'Invalid groupDetails');
    result.groupDetails = {};
    for (const key of ['language', 'courseStudied', 'imageUrl'])
      if (body.groupDetails[key] !== undefined)
        result.groupDetails[key] = string(
          body.groupDetails[key],
          key,
          2000,
          false
        );
    if (body.groupDetails.regularTime !== undefined) {
      const value = body.groupDetails.regularTime;
      if (!value || typeof value !== 'object')
        throw fail(400, 'Invalid regularTime');
      result.groupDetails.regularTime = {};
      for (const key of ['start', 'end'])
        if (value[key] !== undefined)
          result.groupDetails.regularTime[key] = string(
            value[key],
            key,
            100,
            false
          );
    }
  }
  return result;
}
function preferences(body) {
  if (body === undefined) return undefined;
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw fail(400, 'Invalid studyPreferences');
  const result = {};
  if (body.preferredTime !== undefined) {
    if (
      typeof body.preferredTime !== 'string' ||
      !Number.isFinite(Date.parse(body.preferredTime))
    )
      throw fail(400, 'Invalid preferredTime');
    result.preferredTime = new Date(body.preferredTime);
  }
  if (body.preferredDuration !== undefined)
    result.preferredDuration = positive(
      body.preferredDuration,
      'preferredDuration',
      1440
    );
  if (body.preferredFormat !== undefined) {
    if (!['in-person', 'virtual', 'hybrid'].includes(body.preferredFormat))
      throw fail(400, 'Invalid preferredFormat');
    result.preferredFormat = body.preferredFormat;
  }
  if (body.additionalNotes !== undefined)
    result.additionalNotes = string(
      body.additionalNotes,
      'additionalNotes',
      2000,
      false
    );
  return result;
}
function typeFields(kind, body) {
  const result = {};
  const takeText = (name, max = 200) => {
    if (body[name] !== undefined) result[name] = string(body[name], name, max);
  };
  const takeEnum = (name, values) => {
    if (body[name] !== undefined) {
      if (!values.includes(body[name])) throw fail(400, 'Invalid ' + name);
      result[name] = body[name];
    }
  };
  const takeArray = (name) => {
    if (body[name] !== undefined) {
      if (!Array.isArray(body[name]) || body[name].length > 50)
        throw fail(400, 'Invalid ' + name);
      result[name] = body[name].map((value) => string(value, name, 200));
    }
  };
  if (kind === 'GroupSession') {
    takeText('groupName');
    if (body.groupSize !== undefined) {
      result.groupSize = positive(body.groupSize, 'groupSize', 100);
      if (result.groupSize < 2) throw fail(400, 'groupSize must be at least 2');
    }
    takeEnum('studyFormat', [
      'lecture',
      'discussion',
      'practice',
      'review',
      'mixed',
    ]);
    takeArray('prerequisites');
    if (body.agenda !== undefined) {
      if (!Array.isArray(body.agenda) || body.agenda.length > 50)
        throw fail(400, 'Invalid agenda');
      result.agenda = body.agenda.map((row) => ({
        topic: string(row?.topic, 'agenda topic', 200),
        duration: positive(row?.duration, 'agenda duration', 1440),
        ...(row.description === undefined
          ? {}
          : {
              description: string(
                row.description,
                'agenda description',
                2000,
                false
              ),
            }),
      }));
    }
    if (body.recurring !== undefined) {
      const value = body.recurring;
      if (!value || typeof value !== 'object' || Array.isArray(value))
        throw fail(400, 'Invalid recurring');
      result.recurring = {};
      if (value.isRecurring !== undefined) {
        if (typeof value.isRecurring !== 'boolean')
          throw fail(400, 'Invalid isRecurring');
        result.recurring.isRecurring = value.isRecurring;
      }
      if (value.frequency !== undefined) {
        if (
          !['daily', 'weekly', 'biweekly', 'monthly'].includes(value.frequency)
        )
          throw fail(400, 'Invalid frequency');
        result.recurring.frequency = value.frequency;
      }
      if (value.endDate !== undefined) {
        if (
          typeof value.endDate !== 'string' ||
          !Number.isFinite(Date.parse(value.endDate))
        )
          throw fail(400, 'Invalid recurring endDate');
        result.recurring.endDate = new Date(value.endDate);
      }
    }
  }
  if (kind === 'OneOnOneSession') {
    if (body.preferredStudyPartner !== undefined)
      result.preferredStudyPartner = id(
        body.preferredStudyPartner,
        'partner ID'
      );
    takeArray('preferredStudyTopics');
    takeEnum('preferredStudyStyle', [
      'discussion',
      'practice',
      'review',
      'mixed',
    ]);
    takeText('languagePreference');
  }
  if (kind === 'QuickSession') {
    takeText('topicFocus');
    takeEnum('studyType', ['question', 'concept', 'problem-solving', 'review']);
    takeEnum('urgency', ['low', 'medium', 'high']);
    if (body.maxDuration !== undefined)
      result.maxDuration = positive(body.maxDuration, 'maxDuration', 1440);
  }
  if (kind && body.virtualMeetingLink !== undefined) {
    const value = string(body.virtualMeetingLink, 'virtualMeetingLink', 2000);
    let parsed;
    try {
      parsed = new URL(value);
    } catch (_) {
      throw fail(400, 'Invalid meeting URL');
    }
    if (!['https:', 'http:'].includes(parsed.protocol))
      throw fail(400, 'Invalid meeting URL');
    result.virtualMeetingLink = value;
  }
  for (const name of kind === 'GroupSession'
    ? ['materials', 'studyMaterials']
    : ['studyMaterials'])
    if (body[name] !== undefined) {
      if (!Array.isArray(body[name]) || body[name].length > 50)
        throw fail(400, 'Invalid ' + name);
      result[name] = body[name].map((row) => {
        if (!row || typeof row !== 'object')
          throw fail(400, 'Invalid material');
        const value = {};
        for (const key of ['title', 'description', 'link'])
          if (row[key] !== undefined)
            value[key] = string(
              row[key],
              key,
              key === 'description' ? 5000 : 2000,
              false
            );
        if (value.link) {
          let url;
          try {
            url = new URL(value.link);
          } catch (_) {
            throw fail(400, 'Invalid material link');
          }
          if (!['http:', 'https:'].includes(url.protocol))
            throw fail(400, 'Invalid material link');
        }
        return value;
      });
    }
  return result;
}
async function sync(session, transaction) {
  const rows = await Interest.find({
    session: session._id,
    status: { $ne: 'cancelled' },
  }).session(transaction);
  session.interestedUsers = rows.map((row) => ({
    user: row.user,
    status: row.status,
    timestamp: row.createdAt,
  }));
  session.currentParticipants =
    1 + rows.filter((row) => row.status === 'accepted').length;
  if (session.currentParticipants > session.maxParticipants)
    throw fail(409, 'Session is full');
  await session.save({ session: transaction });
}
async function expressInterest(sessionId, userId, body) {
  let result;
  await mongoose.connection.transaction(async (transaction) => {
    const session = await load(sessionId, userId, transaction);
    if (String(session.creator) === userId)
      throw fail(400, 'Creator cannot express interest in their session');
    if (session.status !== 'active' || session.dateTime <= new Date())
      throw fail(409, 'Session is not accepting interest');
    if (session.isFull) throw fail(409, 'Session is full');
    let interest = await Interest.findOne({
      user: userId,
      session: session._id,
    }).session(transaction);
    if (interest && interest.status !== 'cancelled')
      throw fail(409, 'Interest already expressed');
    const data = {
      user: userId,
      session: session._id,
      status: 'pending',
      message:
        body.message === undefined
          ? undefined
          : string(body.message, 'message', 500, false),
      studyPreferences: preferences(body.studyPreferences),
    };
    if (!interest) interest = new Interest(data);
    else Object.assign(interest, data);
    await interest.save({ session: transaction });
    await sync(session, transaction);
    result = interest;
  });
  return result;
}
async function changeInterest(
  sessionId,
  userId,
  requester,
  status,
  message,
  cancelling = false
) {
  if (
    !['pending', 'accepted', 'rejected', 'cancelled'].includes(status) ||
    (!cancelling && status === 'cancelled')
  )
    throw fail(400, 'Invalid interest status');
  id(userId, 'user ID');
  let result;
  await mongoose.connection.transaction(async (transaction) => {
    const session = await load(sessionId, requester.id, transaction);
    if (cancelling) {
      if (userId !== requester.id)
        throw fail(403, 'Only your own interest can be cancelled');
    } else owner(session.creator, requester);
    const interest = await Interest.findOne({
      session: session._id,
      user: userId,
    }).session(transaction);
    if (!interest) throw fail(404, 'Interest not found');
    if (status === 'accepted' && session.status !== 'active')
      throw fail(409, 'Session is not active');
    if (interest.status !== status) {
      if (interest.status === 'cancelled' && !cancelling)
        throw fail(409, 'Student must request to join again');
      interest.status = status;
      interest.notifications.push({
        type: 'status_change',
        message:
          message === undefined
            ? 'Your interest in "' + session.title + '" is now ' + status
            : string(message, 'message', 500),
      });
      await interest.save({ session: transaction });
      await sync(session, transaction);
    }
    result = interest;
  });
  return result;
}
module.exports = {
  visibility,
  accessible,
  load,
  fields,
  typeFields,
  positive,
  expressInterest,
  changeInterest,
};
