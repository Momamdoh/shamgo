const mongoose = require("mongoose");
const Joi = require("joi");
const jwt = require("jsonwebtoken");

const UserSchema = new mongoose.Schema(
  {
    email: {
      type: String,
      required: true,
      trim: true,
      minlength: 5,
      maxlength: 100,
      unique: true,
    },
    phone: {
      type: String,
      trim: true,
    },
    fname: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 100,
    },
    isAdmin: {
      type: Boolean,
      default: false,
    },
    adminRole: {
      type: String,
      enum: ["executive", "accountant", "customer_service", "review_support", "field_agent"],
      default: null,
    },
    adminEnabled: { type: Boolean, default: true },
    lname: {
      type: String,
      required: true,
      trim: true,
      minlength: 2,
      maxlength: 100,
    },
    password: {
      type: String,
      required: true,
      trim: true,
      minlength: 6,
    },
    gender: {
      type: String,
      enum: ["male", "female"],
      required: true,
    },
    isDriver: {
      type: Boolean,
      default: false,
    },
    isVerified: {
      type: Boolean,
      default: false,
    },
    verificationCode: {
      type: Number,
    },
    image: {
      type: String,
      default:
        "https://w7.pngwing.com/pngs/178/595/png-transparent-user-profile-computer-icons-login-user-avatars.png",
    },
    fcmToken: {
      type: String,
      default: null,
    },
    resetPasswordCode: {
      type: Number,
      default: null,
    },
    resetPasswordExpire: {
      type: Date,
      default: null,
    },
    stripeCustomerId: {
      type: String,
      default: null,
    },
    isOnline: {
      type: Boolean,
      default: false,
    },
    accountStatus: {
      type: String,
      enum: ["active", "suspended", "deleted"],
      default: "active",
    },
    location: {
      type: {
        type: String,
        enum: ["Point"],
        default: "Point",
      },
      coordinates: {
        type: [Number],
        default: [0, 0],
      },
    },
  },
  { timestamps: true }
);

UserSchema.index({ location: "2dsphere" });
UserSchema.index(
  { phone: 1 },
  { unique: true, partialFilterExpression: { phone: { $type: "string" } } }
);

UserSchema.methods.generateToken = function () {
  return jwt.sign(
    {
      id: this._id,
      role: "user",
      isAdmin: this.isAdmin === true && this.email === "admin@gmail.com" && this.adminEnabled !== false,
    },
    process.env.JWT_SECRET_KEY,
    { expiresIn: "30d" }
  );
};

const User = mongoose.model("User", UserSchema);

function ValidateUserRegister(obj) {
  const schema = Joi.object({
    email: Joi.string().trim().min(5).max(100).required().email(),
    fname: Joi.string().trim().min(2).max(200).required(),
    lname: Joi.string().trim().min(2).max(200).required(),
    password: Joi.string().trim().min(6).required(),
    gender: Joi.string().valid("male", "female").required(),
    image: Joi.string(),
    fcmToken: Joi.string().optional(),
  });

  return schema.validate(obj);
}

function ValidateUserLogin(obj) {
  const schema = Joi.object({
    email: Joi.string().trim().min(5).max(100).required().email(),
    password: Joi.string().trim().min(6).required(),
  });

  return schema.validate(obj);
}

function ValidateUserUpdate(obj) {
  const schema = Joi.object({
    fname: Joi.string().trim().min(2).max(200),
    lname: Joi.string().trim().min(2).max(200),
    oldPassword: Joi.string(),
    password: Joi.string().trim().min(6),
    image: Joi.string(),
    gender: Joi.string().valid("male", "female"),
    fcmToken: Joi.string().optional(),
    location: Joi.object({
      type: Joi.string().valid("Point"),
      coordinates: Joi.array().items(Joi.number()).length(2),
    }),
  });

  return schema.validate(obj);
}

module.exports = {
  User,
  ValidateUserLogin,
  ValidateUserRegister,
  ValidateUserUpdate,
};
