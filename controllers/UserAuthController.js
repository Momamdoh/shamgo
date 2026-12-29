const asyncHandler = require("express-async-handler");
const { User, ValidateUserLogin, ValidateUserRegister } = require("../models/User");
const bcrypt = require("bcrypt");
const nodemailer = require("nodemailer");
const { OAuth2Client } = require("google-auth-library");

const isAccountDisabled = (account) =>
  account?.accountStatus === "suspended" || account?.accountStatus === "deleted";

const client = new OAuth2Client(
  "505734929718-9hta8itmql8osatj6stgf55duncqt3oq.apps.googleusercontent.com"
);

const DEFAULT_MALE_IMAGE =
  "https://img.magnific.com/free-psd/3d-illustration-human-avatar-profile_23-2150671159.jpg?semt=ais_hybrid&w=740&q=80";

const DEFAULT_FEMALE_IMAGE =
  "https://img.magnific.com/free-psd/3d-illustration-human-avatar-profile_23-2150671136.jpg?semt=ais_hybrid&w=740&q=80";

const generateVerificationCode = () => {
  return Math.floor(100000 + Math.random() * 900000);
};

/**
 * SIGNUP
 */
const crypto = require("crypto");
const WHAPI_TOKEN = "OlumTSBDxi1pCwsMy0p2NeOhu7eurGQH";
const mongoose = require("mongoose");

const customerOtpSchema = new mongoose.Schema({
  _id: String,
  sendTimes: [Date],
  challenge: String,
  signupHash: String,
  codeHash: String,
  expiresAt: Date,
  attempts: Number,
  purgeAt: Date,
}, { versionKey: false });

customerOtpSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

const CustomerSignupOtp = mongoose.models.CustomerSignupOtp ||
  mongoose.model("CustomerSignupOtp", customerOtpSchema);

const otpHash = (value) =>
  crypto.createHmac("sha256", process.env.JWT_SECRET_KEY)
    .update(value).digest("hex");

const signupFail = (res, message) =>
  res.status(200).json({ status: "fail", message });

const Signup = asyncHandler(async (req, res) => {
  const { fname, lname, password, email, gender, phone, otp, challenge } = req.body;

  if (typeof phone !== "string" || !/^\+?[1-9]\d{7,14}$/.test(phone.trim())) {
    return signupFail(res, { phone: "Enter the international WhatsApp number (e.g. 963... or 20...)" });
  }

  const normalizedPhone = phone.trim().replace(/^\+/, "");
  const { error, value } = ValidateUserRegister({
    fname, lname, password, email, gender,
  });

  if (error) {
    return signupFail(res, { [error.details[0].path[0]]: error.details[0].message });
  }

  if (value.fname.length < 3 || value.fname.length > 100 ||
      value.lname.length < 3 || value.lname.length > 100) {
    return signupFail(res, "First and last names must contain 3 to 100 characters");
  }

  if (!WHAPI_TOKEN || !process.env.JWT_SECRET_KEY) {
    return signupFail(res, "OTP service is not configured");
  }

  if (await User.exists({ email: value.email })) {
    return signupFail(res, { email: "Email already in use" });
  }

  if (await User.exists({ phone: normalizedPhone })) {
    return signupFail(res, { phone: "Phone already in use" });
  }

  const signupHash = otpHash(JSON.stringify([
    normalizedPhone, value.email, value.fname, value.lname, password, value.gender,
  ]));
  const now = new Date();

  // First request (or resend): reserve one of three sends per rolling hour.
  if (otp === undefined && challenge === undefined) {
    const code = String(crypto.randomInt(100000, 1000000));
    const newChallenge = crypto.randomBytes(32).toString("hex");
    const expiresAt = new Date(now.getTime() + 5 * 60 * 1000);

    try {
      await CustomerSignupOtp.updateOne(
        { _id: normalizedPhone },
        { $setOnInsert: { sendTimes: [], purgeAt: new Date(now.getTime() + 86400000) } },
        { upsert: true, setDefaultsOnInsert: false }
      );
    } catch (err) {
      if (err.code !== 11000) throw err;
    }

    const reserved = await CustomerSignupOtp.findOneAndUpdate(
      {
        _id: normalizedPhone,
        $or: [
          { "sendTimes.2": { $exists: false } },
          { "sendTimes.2": { $lte: new Date(now.getTime() - 60 * 60 * 1000) } },
        ],
      },
      {
        $push: { sendTimes: { $each: [now], $position: 0, $slice: 3 } },
        $set: {
          challenge: newChallenge,
          signupHash,
          codeHash: otpHash(`${newChallenge}:${code}`),
          expiresAt,
          attempts: 0,
          purgeAt: new Date(now.getTime() + 86400000),
        },
      },
      { new: true }
    );

    if (!reserved) {
      return signupFail(res, "Maximum 3 OTP requests per phone per hour");
    }

    try {
      const response = await fetch("https://gate.whapi.cloud/messages/text", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${WHAPI_TOKEN}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({
          to: normalizedPhone,
          body: `أهلاً وسهلاً فيك بـ شام جو | Sham Go 🌿\n\nكود التحقق تبعك: ${code}\n\nلا تشاركه مع حدا.`,
        }),
        signal: AbortSignal.timeout(15000),
      });

      const data = await response.json();
      if (!response.ok || data.sent !== true || data.error) {
        throw new Error("Whapi rejected the request");
      }
    } catch (err) {
      await CustomerSignupOtp.updateOne(
        { _id: normalizedPhone, challenge: newChallenge },
        { $unset: { challenge: 1, signupHash: 1, codeHash: 1, expiresAt: 1 } }
      );
      return signupFail(res, "Could not send WhatsApp OTP. Please try again.");
    }

    return res.status(200).json({
      status: "otp_required",
      data: { challenge: newChallenge, expiresIn: 300 },
    });
  }

  // Second request: verify and consume the challenge once.
  if (typeof challenge !== "string" || !/^[a-f0-9]{64}$/.test(challenge) ||
      typeof otp !== "string" || !/^\d{6}$/.test(otp)) {
    return signupFail(res, "Invalid verification code");
  }

  const filter = {
    _id: normalizedPhone,
    challenge,
    signupHash,
    expiresAt: { $gt: now },
    attempts: { $lt: 5 },
  };

  const record = await CustomerSignupOtp.findOneAndUpdate(
    filter, { $inc: { attempts: 1 } }, { new: true }
  );

  if (!record || record.codeHash !== otpHash(`${challenge}:${otp}`)) {
    return signupFail(res, "Invalid or expired code, or too many attempts. Request a new code if needed.");
  }

  const hashedPassword = await bcrypt.hash(password, 10);

  const consumed = await CustomerSignupOtp.findOneAndUpdate(
    {
      _id: normalizedPhone,
      challenge,
      signupHash,
      codeHash: record.codeHash,
      expiresAt: { $gt: new Date() },
    },
    { $unset: { challenge: 1, signupHash: 1, codeHash: 1, expiresAt: 1 } }
  );

  if (!consumed) {
    return signupFail(res, "Code expired or already used. Request a new code.");
  }

  let result;
  try {
    result = await new User({
      email: value.email,
      password: hashedPassword,
      fname: value.fname,
      lname: value.lname,
      gender: value.gender,
      phone: normalizedPhone,
      isVerified: true,
      verificationCode: null,
      image: value.gender === "female" ? DEFAULT_FEMALE_IMAGE : DEFAULT_MALE_IMAGE,
    }).save();
  } catch (err) {
    if (err.code === 11000) return signupFail(res, "Email or phone already in use");
    return signupFail(res, "Could not create account. Request a new code and try again.");
  }

  const token = result.generateToken();
  const { password: _, ...userData } = result._doc;

  return res.status(200).json({
    status: "success",
    data: { ...userData, token },
    token,
  });
});

/**
 * VERIFY EMAIL
 */
const verifyEmail = asyncHandler(async (req, res) => {
  return res.status(200).json({
    status: "success",
    message: "Email verification is disabled",
  });
});

/**
 * LOGIN
 */
const login = asyncHandler(async (req, res) => {
  console.log("Login request received");

  const { email, password, auth_provider, google_token } = req.body;
  let foundUser = null;
  const message = {};

  if (auth_provider === "google") {
    console.log("Google login flow started");

    if (!google_token) {
      return res.status(400).json({ status: "fail", message: "Google token is required" });
    }

    try {
      console.log("Verifying Google token...");

      const ticket = await client.verifyIdToken({
        idToken: google_token,
        audience: "505734929718-9hta8itmql8osatj6stgf55duncqt3oq.apps.googleusercontent.com",
      });

      const payload = ticket.getPayload();
      const userEmail = payload.email;

      console.log("Google email:", userEmail);

      foundUser = await User.findOne({ email: userEmail });

      console.log("User exists:", !!foundUser);

      if (!foundUser) {
        console.log("Creating new Google user");

        const newUser = new User({
          fname: payload.given_name || "",
          lname: payload.family_name || "",
          email: userEmail,
          image: payload.picture || DEFAULT_MALE_IMAGE,
          isVerified: true,
          password: "GoogleAuth",
          gender: "male",
        });

        foundUser = await newUser.save();
        console.log("New Google user created:", foundUser._id);
      } else {
        console.log("Existing Google user logged in:", foundUser._id);
      }
    } catch (error) {
      console.log("Google login error:", error.message);
      return res.status(400).json({ status: "fail", message: "Invalid Google token" });
    }
  } else {
    console.log("Normal login flow");

    const { error } = ValidateUserLogin(req.body);
    if (error) {
      return res.status(400).json({
        status: "fail",
        message: error.details[0].message,
      });
    }

    if (!email) message.email = "Email is required";
    if (!password) message.password = "Password is required";

    foundUser = await User.findOne({ email });

    console.log("User found:", !!foundUser);

    if (foundUser) {
      const match = await bcrypt.compare(password, foundUser.password);
      console.log("Password match:", match);

      if (!match) message.password = "Invalid password";
    }

    if (Object.keys(message).length > 0) {
      console.log("Login validation errors:", message);
      return res.status(200).json({ status: "fail", message });
    }
  }

  if (!foundUser) {
    console.log("User not found");
    return res.status(500).json({ status: "fail", message: "User not found" });
  }

  // Administrative suspension is independent of verification and subscriptions.
  if (isAccountDisabled(foundUser)) {
    return res.status(200).json({
      status: "fail",
      code: "ACCOUNT_DISABLED",
      message: { email: "الحساب موقوف أو محذوف من الإدارة، يرجى التواصل مع الدعم" },
    });
  }

  foundUser.isOnline = true;
  await foundUser.save();

  const token = foundUser.generateToken();
  console.log("Login success, token generated");

  const { password: _, ...data } = foundUser._doc;

  res.status(200).json({
    status: "success",
    data,
    token,
  });
});

/**
 * FCM TOKEN
 */
const UserFcmToken = asyncHandler(async (req, res) => {
  console.log("FCM update request received");
  console.log("Body:", req.body);

  const { _id, fcmToken } = req.body;

  if (!_id) {
    return res.status(400).json({
      status: "fail",
      message: "Missing user id",
    });
  }

  const user = await User.findById(_id);

  console.log("User found:", !!user);

  if (!user) {
    return res.status(404).json({
      status: "fail",
      message: "User not found",
    });
  }

  if (isAccountDisabled(user)) {
    return res.status(403).json({
      status: "fail",
      code: "ACCOUNT_DISABLED",
      message: "الحساب موقوف أو محذوف من الإدارة",
    });
  }

  user.fcmToken = fcmToken;
  user.isOnline = !!fcmToken;

  await user.save();

  console.log("FCM token updated for user:", user._id);
  console.log("Saved token:", user.fcmToken);

  res.status(200).json({
    status: "success",
    message: "FCM updated",
    userId: user._id,
    email: user.email,
    fcmToken: user.fcmToken,
  });
});


const sendUserResetCode = asyncHandler(async (req, res) => {
  console.log("User reset password request received");

  const { email } = req.body;

  if (!email) {
    return res.status(200).json({
      status: "fail",
      message: { email: "Email is required" },
    });
  }

  const user = await User.findOne({ email });

  console.log("User found:", !!user);

  if (!user) {
    return res.status(200).json({
      status: "fail",
      message: { email: "Account not found" },
    });
  }

  const resetCode = generateVerificationCode();


  user.resetPasswordCode = resetCode;
  user.resetPasswordExpire = new Date(Date.now() + 10 * 60 * 1000);

  await user.save();

  const transporter = nodemailer.createTransport({
    service: "gmail",
    auth: {
      user: process.env.USER_EMAIL,
      pass: process.env.USER_PASSWORD,
    },
  });

  console.log("Sending reset password email to:", email);

  const mailOptions = {
  from: `"Shamgo" <${process.env.USER_EMAIL}>`,
  to: email,
  subject: "Shamgo Reset Password Code",
  text: `Your Shamgo reset password code is: ${resetCode}`,
  html: `
    <div style="font-family: Arial; padding: 20px;">
      <h2>Shamgo Password Reset</h2>
      <p>Your reset password code is:</p>
      <h1 style="letter-spacing: 4px;">${resetCode}</h1>
      <p>This code expires in 10 minutes.</p>
    </div>
  `,
};

  transporter.sendMail(mailOptions, (error, info) => {
    if (error) {
      console.log("Reset email sending failed:", error.message);

      return res.status(200).json({
        status: "fail",
        message: { email: "Failed to send reset password email" },
      });
    }

    console.log("Reset email sent successfully:", info.response);
    console.log("Reset email sent to:", email);

    return res.status(200).json({
      status: "success",
      message: "Reset code sent to email",
      email: email,
    });
  });
});

const verifyUserResetCode = asyncHandler(async (req, res) => {
  const { email, resetCode } = req.body;

  if (!email || !resetCode) {
    return res.status(200).json({
      status: "fail",
      message: "Email and reset code are required",
    });
  }

  const user = await User.findOne({ email });

  if (!user) {
    return res.status(200).json({
      status: "fail",
      message: "Account not found",
    });
  }

  if (
    user.resetPasswordCode !== Number(resetCode) ||
    !user.resetPasswordExpire ||
    user.resetPasswordExpire < Date.now()
  ) {
    return res.status(200).json({
      status: "fail",
      message: "Invalid or expired reset code",
    });
  }

  return res.status(200).json({
    status: "success",
    message: "Reset code verified",
  });
});

const resetUserPassword = asyncHandler(async (req, res) => {
  const { email, resetCode, password, confirmPassword } = req.body;

  if (!email || !resetCode || !password || !confirmPassword) {
    return res.status(200).json({
      status: "fail",
      message: "All fields are required",
    });
  }

  if (password.length < 6) {
    return res.status(200).json({
      status: "fail",
      message: { password: "Password must be at least 6 characters long" },
    });
  }

  if (password !== confirmPassword) {
    return res.status(200).json({
      status: "fail",
      message: { confirmPassword: "Passwords do not match" },
    });
  }

  const user = await User.findOne({ email });

  if (!user) {
    return res.status(200).json({
      status: "fail",
      message: "Account not found",
    });
  }

  if (
    user.resetPasswordCode !== Number(resetCode) ||
    !user.resetPasswordExpire ||
    user.resetPasswordExpire < Date.now()
  ) {
    return res.status(200).json({
      status: "fail",
      message: "Invalid or expired reset code",
    });
  }

  user.password = await bcrypt.hash(password, 10);
  user.resetPasswordCode = null;
  user.resetPasswordExpire = null;

  await user.save();

  return res.status(200).json({
    status: "success",
    message: "Password changed successfully",
  });
});

module.exports = {
  Signup,
  verifyEmail,
  login,
  UserFcmToken,
  sendUserResetCode,
  verifyUserResetCode,
  resetUserPassword,
};