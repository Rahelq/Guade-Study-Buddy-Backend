const mongoose = require('mongoose');
const Post = require('../models/Post');
const User = require('../models/User');
const { wrap, fail, id, string, paging } = require('../utils/apiHelpers');
async function load(value) {
  const post = await Post.findById(id(value, 'post ID'));
  if (!post) throw fail(404, 'Post not found');
  return post;
}
exports.createPost = wrap(async (req, res) =>
  res
    .status(201)
    .json(
      await Post.create({
        user: req.user.id,
        content: string(req.body.content, 'content', 10000),
      })
    )
);
exports.getPosts = wrap(async (req, res) => {
  const { limit, skip } = paging(req.query);
  res.json(
    await Post.find()
      .populate('user', 'name profilePic')
      .sort({ createdAt: -1, _id: -1 })
      .skip(skip)
      .limit(limit)
  );
});
exports.getPostById = wrap(async (req, res) => {
  const post = await load(req.params.id);
  await post.populate([{ path: 'user', select: 'name profilePic' }, { path: 'comments.user', select: 'name profilePic' }]);
  res.json(post);
});
exports.updatePost = wrap(async (req, res) => {
  req.post.content = string(req.body.content, 'content', 10000);
  await req.post.save();
  res.json(req.post);
});
exports.deletePost = wrap(async (req, res) => {
  await mongoose.connection.transaction(async (transaction) => {
    await Post.deleteOne(
      { _id: req.post._id, user: req.user.id },
      { session: transaction }
    );
    await User.updateMany(
      { savedPosts: req.post._id },
      { $pull: { savedPosts: req.post._id } },
      { session: transaction }
    );
  });
  res.json({ message: 'Post deleted successfully' });
});
exports.likePost = wrap(async (req, res) => {
  const post = await load(req.params.id);
  const liked = post.likes.some((value) => String(value) === req.user.id);
  const updated = await Post.findByIdAndUpdate(
    post._id,
    liked
      ? { $pull: { likes: req.user.id } }
      : { $addToSet: { likes: req.user.id } },
    { returnDocument: 'after' }
  );
  if (!updated) throw fail(404, 'Post not found');
  res.json({
    message: liked ? 'Post unliked' : 'Post liked',
    likes: updated.likes.length,
  });
});
exports.addComment = wrap(async (req, res) => {
  const text = string(req.body.text, 'text', 2000);
  const post = await Post.findByIdAndUpdate(
    id(req.params.id, 'post ID'),
    { $push: { comments: { user: req.user.id, text } } },
    { returnDocument: 'after', runValidators: true }
  ).populate('comments.user', 'name profilePic');
  if (!post) throw fail(404, 'Post not found');
  res.status(201).json(post.comments[post.comments.length - 1]);
});
exports.deleteComment = wrap(async (req, res) => {
  const post = await load(req.params.post_id);
  const commentId = id(req.params.comment_id, 'comment ID');
  const comment = post.comments.id(commentId);
  if (!comment) throw fail(404, 'Comment not found');
  if (String(comment.user) !== req.user.id && String(post.user) !== req.user.id)
    throw fail(403, 'Only the comment or post creator can delete this comment');
  const result = await Post.updateOne(
    { _id: post._id, 'comments._id': commentId },
    { $pull: { comments: { _id: commentId } } }
  );
  if (!result.modifiedCount) throw fail(404, 'Comment not found');
  res.json({ message: 'Comment deleted successfully' });
});
exports.savePost = wrap(async (req, res) => {
  const post = await load(req.params.id);
  const removed = await User.findOneAndUpdate(
    { _id: req.user.id, savedPosts: post._id },
    { $pull: { savedPosts: post._id } }
  );
  if (!removed)
    await User.updateOne(
      { _id: req.user.id },
      { $addToSet: { savedPosts: post._id } }
    );
  res.json({ message: removed ? 'Post unsaved' : 'Post saved' });
});
exports.sharePost = wrap(async (req, res) => {
  const post = await Post.findByIdAndUpdate(
    id(req.params.id, 'post ID'),
    { $inc: { shares: 1 } },
    { returnDocument: 'after' }
  );
  if (!post) throw fail(404, 'Post not found');
  res.json({ message: 'Post shared successfully', shares: post.shares });
});
