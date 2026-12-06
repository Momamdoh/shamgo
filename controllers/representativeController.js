const jwt = require("jsonwebtoken");
const bcrypt = require("bcrypt");
const Representative = require("../models/Representative");
const ShopVisit = require("../models/ShopVisit");
const { User } = require("../models/User");
const secret = () =>
  require("crypto")
    .createHmac("sha256", process.env.JWT_SECRET_KEY)
    .update("shamgo-representatives-v1")
    .digest("hex");
const fail = (res, code, message) =>
  res.status(code).json({ status: "fail", message });
const wrap = (fn) => async (req, res, next) => {
  try {
    await fn(req, res, next);
  } catch (e) {
    if (e.code === 11000)
      return fail(res, 409, "Email or shop phone already registered");
    next(e);
  }
};
const validId = (id) => typeof id === "string" && /^[a-f0-9]{24}$/i.test(id);
const str = (x, max) =>
  typeof x === "string" && x.trim().length <= max ? x.trim() : "";
const phone = (x) => {
  const p = str(x, 40)
    .replace(/[\s().-]/g, "")
    .replace(/^00/, "+");
  return /^\+[1-9]\d{7,14}$/.test(p) ? p : "";
};
const email = (x) => str(x, 150).toLowerCase();
const dateKey = (d) => {
  const p = new Intl.DateTimeFormat("en-CA", {
    timeZone: process.env.REPRESENTATIVE_TIMEZONE || "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(d);
  const get = (k) => p.find((v) => v.type === k).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
};
const dayFilter = (x) =>
  typeof x === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(x) &&
  !isNaN(Date.parse(x)) &&
  new Date(x).toISOString().slice(0, 10) === x;
exports.createRepresentative = wrap(async (req, res) => {
  const b = req.body || {},
    name = str(b.name, 120),
    address = email(b.email),
    p = phone(b.phone),
    pw = b.password;
  if (
    !name ||
    !/^\S+@\S+\.\S+$/.test(address) ||
    !p ||
    typeof pw !== "string" ||
    pw.length < 12 ||
    Buffer.byteLength(pw) > 72
  )
    return fail(
      res,
      400,
      "Enter valid data, international phone and password (12+ characters, max 72 bytes)",
    );
  await Representative.createIndexes();
  await Representative.create({
    name,
    email: address,
    phone: p,
    password: await bcrypt.hash(pw, 12),
    status: "active",
  });
  res
    .status(201)
    .json({ status: "success", message: "Representative account created" });
});
exports.login = wrap(async (req, res) => {
  const b = req.body || {};
  if (typeof b.password !== "string" || Buffer.byteLength(b.password) > 72)
    return fail(res, 401, "Invalid credentials");
  const r = await Representative.findOne({ email: email(b.email) }).select(
    "+password",
  );
  if (!r || !(await bcrypt.compare(b.password, r.password)))
    return fail(res, 401, "Invalid credentials");
  if (r.status !== "active")
    return fail(
      res,
      403,
      r.status === "pending" ? "Awaiting approval" : "Account disabled",
    );
  const token = jwt.sign(
    { sub: String(r._id), scope: "representative" },
    secret(),
    {
      algorithm: "HS256",
      expiresIn: "12h",
      issuer: "shamgo-representatives",
      audience: "representative-api",
    },
  );
  res.json({ status: "success", token, name: r.name });
});
exports.auth = wrap(async (req, res, next) => {
  const t = (req.headers.authorization || "").match(/^Bearer (.+)$/i)?.[1];
  if (!t) return fail(res, 401, "Authentication required");
  let c;
  try {
    c = jwt.verify(t, secret(), {
      algorithms: ["HS256"],
      issuer: "shamgo-representatives",
      audience: "representative-api",
    });
  } catch (e) {
    return fail(res, 401, "Invalid or expired token");
  }
  if (c.scope !== "representative" || !validId(c.sub))
    return fail(res, 403, "Permission denied");
  const r = await Representative.findOne({ _id: c.sub, status: "active" })
    .select("_id name")
    .lean();
  if (!r) return fail(res, 403, "Account unavailable");
  req.representative = r;
  next();
});
exports.createVisit = wrap(async (req, res) => {
  const b = req.body || {},
    shopName = str(b.shopName, 150),
    p = phone(b.phone),
    address = str(b.address, 500),
    method = b.locationMethod;
  if (
    !shopName ||
    !p ||
    !["gps", "manual"].includes(method) ||
    (method === "manual" && !address)
  )
    return fail(
      res,
      400,
      "Shop name, international phone and location required",
    );
  const gps = method === "gps";
  if (
    gps &&
    (!Number.isFinite(b.latitude) ||
      !Number.isFinite(b.longitude) ||
      Math.abs(b.latitude) > 90 ||
      Math.abs(b.longitude) > 180)
  )
    return fail(res, 400, "Invalid GPS coordinates");
  await ShopVisit.createIndexes();
  const now = new Date();
  const record = await ShopVisit.create({
    representative: req.representative._id,
    shopName,
    phone: p,
    address,
    ownerName: str(b.ownerName, 120),
    notes: str(b.notes, 500),
    locationMethod: method,
    ...(gps ? { latitude: b.latitude, longitude: b.longitude } : {}),
    day: dateKey(now),
    commissionCents: 150,
    currency: "USD",
    createdAt: now,
  });
  res.status(201).json({ status: "success", record });
});
async function summary(id, day) {
  const rows = await ShopVisit.aggregate([
    { $match: { representative: id, day } },
    {
      $group: {
        _id: null,
        count: { $sum: 1 },
        commissionCents: { $sum: "$commissionCents" },
      },
    },
  ]);
  return rows[0] || { count: 0, commissionCents: 0 };
}
function pageOf(q) {
  return Math.max(1, Math.min(10000, parseInt(q, 10) || 1));
}
exports.mine = wrap(async (req, res) => {
  const day = req.query.day || dateKey(new Date());
  if (!dayFilter(day)) return fail(res, 400, "Invalid date");
  const page = pageOf(req.query.page),
    filter = { representative: req.representative._id, day };
  const [stats, records] = await Promise.all([
    summary(req.representative._id, day),
    ShopVisit.find(filter)
      .sort({ createdAt: -1 })
      .skip((page - 1) * 50)
      .limit(50)
      .lean(),
  ]);
  res.json({ status: "success", day, page, ...stats, records });
});
exports.manager = wrap(async (req, res, next) => {
  const a = req.adminActor;
  if (a?.role === "owner") return next();
  if (
    a?.role === "field_agent" &&
    (await User.exists({
      _id: a.id,
      email: /^omran\.waleed\.shamgo@gmail\.com$/i,
      isAdmin: true,
      adminRole: "field_agent",
      adminEnabled: { $ne: false },
    }))
  )
    return next();
  return fail(res, 403, "Permission denied");
});
exports.list = wrap(async (req, res) => {
  const day = req.query.day || dateKey(new Date());
  if (!dayFilter(day)) return fail(res, 400, "Invalid date");
  const page = pageOf(req.query.page);
  const [reps, total] = await Promise.all([
    Representative.find()
      .select("name email phone status createdAt")
      .sort({ _id: -1 })
      .skip((page - 1) * 50)
      .limit(50)
      .lean(),
    Representative.countDocuments(),
  ]);
  const counts = await ShopVisit.aggregate([
    { $match: { day, representative: { $in: reps.map((r) => r._id) } } },
    {
      $group: {
        _id: "$representative",
        count: { $sum: 1 },
        commissionCents: { $sum: "$commissionCents" },
      },
    },
  ]);
  const byId = new Map(counts.map((r) => [String(r._id), r]));
  res.json({
    status: "success",
    day,
    page,
    total,
    records: reps.map((r) => ({
      ...r,
      count: byId.get(String(r._id))?.count || 0,
      commissionCents: byId.get(String(r._id))?.commissionCents || 0,
    })),
  });
});
exports.details = wrap(async (req, res) => {
  if (!validId(req.params.id)) return fail(res, 400, "Invalid ID");
  const r = await Representative.findById(req.params.id)
    .select("name email phone status")
    .lean();
  if (!r) return fail(res, 404, "Not found");
  const day = req.query.day || dateKey(new Date());
  if (!dayFilter(day)) return fail(res, 400, "Invalid date");
  const page = pageOf(req.query.page);
  const [stats, records] = await Promise.all([
    summary(r._id, day),
    ShopVisit.find({ representative: r._id, day })
      .sort({ createdAt: -1 })
      .skip((page - 1) * 50)
      .limit(50)
      .lean(),
  ]);
  res.json({
    status: "success",
    day,
    page,
    representative: r,
    ...stats,
    records,
  });
});
exports.setStatus = wrap(async (req, res) => {
  const status = req.body?.status;
  if (!validId(req.params.id) || !["active", "disabled"].includes(status))
    return fail(res, 400, "Invalid status");
  const r = await Representative.findByIdAndUpdate(
    req.params.id,
    { $set: { status } },
    { new: true, runValidators: true },
  )
    .select("name status")
    .lean();
  if (!r) return fail(res, 404, "Not found");
  res.json({ status: "success", record: r });
});
