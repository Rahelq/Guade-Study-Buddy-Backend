const { body, validationResult } = require('express-validator');

const validateRegistration = [
  body('name')
    .isString()
    .bail()
    .trim()
    .isLength({ min: 1, max: 200 })
    .withMessage('Name is required (maximum 200 characters).'),
  body('username')
    .isString()
    .bail()
    .trim()
    .isLength({ min: 1, max: 100 })
    .withMessage('Username is required (maximum 100 characters).'),
  body('email')
    .isString()
    .bail()
    .notEmpty()
    .withMessage('Email is required.')
    .isEmail()
    .withMessage('Invalid email format.')
    .normalizeEmail(),
  body('password')
    .isString()
    .bail()
    .notEmpty()
    .withMessage('Password is required.')
    .isLength({ min: 8 })
    .withMessage('Password must be at least 8 characters long.')
    .custom((value) => Buffer.byteLength(value, 'utf8') <= 72)
    .withMessage('Password must be at most 72 UTF-8 bytes.'),
  (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res
        .status(400)
        .json({ errors: errors.array().map(({ value, ...error }) => error) });
    }
    next();
  },
];

const validateLogin = [
  body('email')
    .isString()
    .bail()
    .notEmpty()
    .withMessage('Email is required.')
    .isEmail()
    .withMessage('Invalid email format.')
    .normalizeEmail(),
  body('password')
    .isString()
    .bail()
    .notEmpty()
    .withMessage('Password is required.')
    .isLength({ max: 1024 }),
  (req, res, next) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res
        .status(400)
        .json({ errors: errors.array().map(({ value, ...error }) => error) });
    }
    next();
  },
];

const authenticate = require('./authMiddleware');
module.exports = { validateRegistration, validateLogin, authenticate };
