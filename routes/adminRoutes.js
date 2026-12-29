const router = require("express").Router();
const admin = require("../middlewares/dashboardAdmin");
router.use(admin);
const Audit = require("../models/AdminAuditLog");
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
const { Driver } = require("../models/Driver");
const { Order } = require("../models/Order");
const { Trader } = require("../models/Trader");
const { TraderAd } = require("../models/TraderAd");
const { User } = require("../models/User");
const { Wallet } = require("../models/Wallet");
const { WalletTransaction } = require("../models/WalletTransaction");
const { Trip } = require("../models/trip");
const sections = new Map([
  [
    "users",
    {
      model: User,
      fields: "fname lname email phone gender image isVerified isOnline isAdmin accountStatus createdAt",
    },
  ],
  [
    "drivers",
    {
      model: Driver,
      fields:
        "firstname lastname email phone image vehicleCategory carType carNumber adminApprovalStatus isOnline isVerified accountStatus createdAt",
    },
  ],
  [
    "traders",
    {
      model: Trader,
      fields:
        "name institutionName address email phone image category adminApprovalStatus isVerified isOnline accountStatus createdAt",
    },
  ],
  [
    "trips",
    {
      model: Trip,
      fields:
        "user driver fname lname phone startText destinationText vehicleCategory price status createdAt",
    },
  ],
  [
    "products",
    {
      model: TraderAd,
      fields: "title description adType category price image isActive adminStatus trader createdAt",
    },
  ],
  ["wallets", { model: Wallet, fields: "user balance currency createdAt" }],
  [
    "transactions",
    {
      model: WalletTransaction,
      fields: "user order type reason amount currency createdAt",
    },
  ],
  [
    "driver-subscriptions",
    {
      model: Driver,
      fields:
        "firstname lastname email image isSubscriptionActive subscriptionExpiresAt monthlyPaymentAmount monthlyPaymentCurrency lastMonthlyPaymentAt",
    },
  ],
  [
    "trader-subscriptions",
    {
      model: Trader,
      fields:
        "name email image isSubscriptionActive subscriptionExpiresAt monthlyPaymentAmount monthlyPaymentCurrency lastMonthlyPaymentAt",
    },
  ],
  [
    "orders",
    {
      model: Order,
      fields:
        "user phone address status totalPrice paymentMethod paymentStatus createdAt",
    },
  ],
]);
sections.set("activeTrips", {
  ...sections.get("trips"),
  filter: () => ({ status: { $in: ["accepted", "started"] } }),
});
sections.set("pendingOrders", {
  ...sections.get("orders"),
  filter: () => ({ status: "pending" }),
});
sections.set("activeDriverSubscriptions", {
  ...sections.get("driver-subscriptions"),
  filter: () => ({
    isSubscriptionActive: true,
    subscriptionExpiresAt: { $gt: new Date() },
  }),
});
sections.set("activeTraderSubscriptions", {
  ...sections.get("trader-subscriptions"),
  filter: () => ({
    isSubscriptionActive: true,
    subscriptionExpiresAt: { $gt: new Date() },
  }),
});
const activeOrderStates = [
  "pending",
  "accepted",
  "shipped",
  "out_for_delivery",
];
sections.set("currentOrders", {
  model: Order,
  fields: "user phone address status createdAt",
  filter: () => ({ status: { $in: activeOrderStates } }),
});
sections.set("ownDrivers", {
  model: Driver,
  fields: "firstname lastname email phone image adminApprovalStatus createdAt",
  filter: (req) => ({ registeredByStaff: req.adminActor.id }),
});
sections.set("ownTraders", {
  model: Trader,
  fields:
    "name institutionName email phone image adminApprovalStatus createdAt",
  filter: (req) => ({ registeredByStaff: req.adminActor.id }),
});
const finance = new Set([
  "wallets",
  "transactions",
  "driver-subscriptions",
  "trader-subscriptions",
  "activeDriverSubscriptions",
  "activeTraderSubscriptions",
]);
function canRead(role,key){
 if(role==='owner')
  return !['ownDrivers','ownTraders','currentOrders'].includes(key);

 if(role==='executive')
  return ['users','drivers','traders','orders','trips'].includes(key);

 if(role==='accountant')
  return finance.has(key) && key !== 'wallets';

 if(role==='customer_service')
  return key==='currentOrders';

 if(role==='field_agent')
  return ['ownDrivers','ownTraders'].includes(key);

 return false;
}
// Account-specific review permission: never trust an email or role supplied by the client.
async function canReviewRegistrations(req) {
  if (req.adminActor.role === "owner") return true;
  if (req.adminActor.role !== "field_agent") return false;
  return Boolean(
    await User.exists({
      _id: req.adminActor.id,
      email: /^omran\.waleed\.shamgo@gmail\.com$/i,
      isAdmin: true,
      adminRole: "field_agent",
      adminEnabled: { $ne: false },
    }),
  );
}
router.get("/me", async (req, res, next) => {
  try {
    res.json({
      status: "success",
      actor: {
        ...req.adminActor,
        canReviewRegistrations: await canReviewRegistrations(req),
      },
    });
  } catch (e) {
    next(e);
  }
});
const registrationReviewAllowed = async (req, res, next) => {
  try {
    if (!(await canReviewRegistrations(req)))
      return res
        .status(403)
        .json({ status: "fail", message: "Permission denied" });
    next();
  } catch (e) {
    next(e);
  }
};
const pendingRegistrationFilter = {
  adminApprovalStatus: "pending",
  isVerified: true,
  accountStatus: { $nin: ["suspended", "deleted"] },
};
router.get(
  "/registration-review/pending",
  registrationReviewAllowed,
  async (req, res, next) => {
    try {
      const [drivers, traders] = await Promise.all([
        Driver.find(pendingRegistrationFilter)
          .select(
            "_id firstname lastname email phone image licenseImage licenseNumber nationalId carType carNumber vehicleCategory adminApprovalStatus createdAt",
          )
          .sort({ createdAt: -1 })
          .lean(),
        Trader.find(pendingRegistrationFilter)
          .select(
            "_id name address phone institutionName category nationalId email image adminApprovalStatus createdAt",
          )
          .sort({ createdAt: -1 })
          .lean(),
      ]);
      const current =
        req.adminActor.role === "field_agent"
          ? await Promise.all([
              Driver.find({ adminApprovalStatus: "approved" })
                .select(
                  "_id firstname lastname email phone image licenseImage licenseNumber nationalId carType carNumber vehicleCategory adminApprovalStatus isVerified isOnline createdAt",
                )
                .sort({ _id: -1 })
                .lean(),
              Trader.find({ adminApprovalStatus: "approved" })
                .select(
                  "_id name email phone image address institutionName category nationalId adminApprovalStatus isVerified isOnline createdAt",
                )
                .sort({ _id: -1 })
                .lean(),
            ])
          : [[], []];
      res.json({
        status: "success",
        drivers,
        traders,
        current: [
          ...current[0].map((v) => ({ ...v, kind: "drivers" })),
          ...current[1].map((v) => ({ ...v, kind: "traders" })),
        ],
      });
    } catch (e) {
      next(e);
    }
  },
);
router.post(
  "/registration-review/:kind/:id",
  registrationReviewAllowed,
  async (req, res, next) => {
    try {
      const { kind, id } = req.params;
      const { decision, reason } = req.body || {};
      if (
        !["drivers", "traders"].includes(kind) ||
        !/^[a-f0-9]{24}$/i.test(id) ||
        !["approved", "rejected"].includes(decision)
      )
        return res
          .status(400)
          .json({ status: "fail", message: "Invalid review request" });
      if (
        decision === "rejected" &&
        (typeof reason !== "string" || !reason.trim() || reason.length > 500)
      )
        return res
          .status(400)
          .json({ status: "fail", message: "Invalid rejection reason" });
      const model = kind === "drivers" ? Driver : Trader;
      // Compare-and-set prevents overwriting a decision made by another reviewer.
      const record = await model
        .findOneAndUpdate(
          { _id: id, ...pendingRegistrationFilter },
          {
            $set: {
              adminApprovalStatus: decision,
              adminRejectedReason:
                decision === "rejected" ? reason.trim() : null,
              adminReviewedAt: new Date(),
            },
          },
          { new: true, runValidators: true },
        )
        .select("_id email adminApprovalStatus")
        .lean();
      if (!record)
        return res
          .status(409)
          .json({
            status: "fail",
            message: "الطلب غير موجود أو تمت مراجعته بالفعل",
          });
      // Preserve the existing driver email notification behavior; a mail failure cannot undo a saved decision.
      let notificationFailed = false;
      if (kind === "drivers") {
        try {
          const transporter = require("nodemailer").createTransport({
            service: "gmail",
            auth: {
              user: process.env.USER_EMAIL,
              pass: process.env.USER_PASSWORD,
            },
            connectionTimeout: 5000,
            greetingTimeout: 5000,
            socketTimeout: 5000,
          });
          await transporter.sendMail({
            from: `"Shamgo" <${process.env.USER_EMAIL}>`,
            to: record.email,
            subject:
              decision === "approved"
                ? "تمت الموافقة على حساب السائق"
                : "تم رفض حساب السائق",
            text:
              decision === "approved"
                ? "تمت الموافقة على حسابك كسائق في Shamgo. يمكنك الآن تسجيل الدخول."
                : `تم رفض حسابك كسائق في Shamgo. السبب: ${reason.trim()}`,
          });
        } catch (e) {
          notificationFailed = true;
          console.error("Driver review email failed:", e.message);
        }
      }
      res.json({
        status: "success",
        message:
          (decision === "approved"
            ? "تمت الموافقة على الحساب"
            : "تم رفض الحساب مع الاحتفاظ ببياناته") +
          (notificationFailed ? " - تعذر إرسال البريد الإلكتروني" : ""),
        notificationFailed,
      });
    } catch (e) {
      next(e);
    }
  },
);
router.get("/dashboard", async (req, res, next) => {
  try {
    const role = req.adminActor.role;
    const stats = {};
    const keys = [...sections.keys()].filter((k) => canRead(role, k));
    await Promise.all(
      keys.map(async (k) => {
        const s = sections.get(k);
        stats[k] = await s.model.countDocuments(
          role === "executive" && k === "users"
            ? { isAdmin: { $ne: true } }
            : s.filter ? s.filter(req) : {}
        );
      }),
    );
    if (await canReviewRegistrations(req)) {
      if (role === "field_agent") {
        delete stats.ownDrivers;
        delete stats.ownTraders;
        stats.currentRegistrations =
          (await Driver.countDocuments({ adminApprovalStatus: "approved" })) +
          (await Trader.countDocuments({ adminApprovalStatus: "approved" }));
      }
      stats.pendingDrivers = await Driver.countDocuments({
        adminApprovalStatus: "pending",
        isVerified: true,
      });
      stats.pendingTraders = await Trader.countDocuments({
        adminApprovalStatus: "pending",
        isVerified: true,
      });
    }
    if (role === "owner") {
      stats.manageOrders = stats.orders;
      stats.representatives = await require('../models/Representative').countDocuments();
      stats.staff = await User.countDocuments({
        isAdmin: true,
        adminRole: { $ne: null },
        adminEnabled: { $ne: false },
      });
      stats.audit = await Audit.countDocuments();
    }
    if (admin.has(role, "supportChat")) stats.supportChat = null;
    res.json({
      status: "success",
      stats,
      role,
      allowedSections: Object.keys(stats),
    });
  } catch (e) {
    next(e);
  }
});
const owner = (req, res, next) =>
  req.adminActor.role === "owner"
    ? next()
    : res.status(403).json({ status: "fail", message: "Permission denied" });

// Owner-only management of regular accounts and ads.
// "deleted" is a soft-delete: retain references in trips, orders and audits.
const managedSections = new Map([
  ["users", { model: User, fields: ["fname", "lname", "email", "phone", "gender"] }],
  ["drivers", { model: Driver, fields: ["firstname", "lastname", "email", "phone", "vehicleCategory", "carType", "carNumber"] }],
  ["traders", { model: Trader, fields: ["name", "institutionName", "address", "email", "phone"] }],
  ["products", { model: TraderAd, fields: ["title", "description", "price", "adType"] }],
]);

function getManagedTarget(req, res) {
  const config = managedSections.get(req.params.section);
  if (!config || !/^[a-f0-9]{24}$/i.test(req.params.id || "")) {
    res.status(400).json({ status: "fail", message: "Invalid record" });
    return null;
  }
  const filter = { _id: req.params.id };
  if (config.model === User) {
    // Employees, owner and the acting administrator are managed elsewhere.
    if (req.params.id === req.adminActor.id) {
      res.status(403).json({ status: "fail", message: "Administrator account is protected" });
      return null;
    }
    filter.isAdmin = { $ne: true };
    filter.email = { $ne: "admin@gmail.com" };
  }
  return { ...config, filter };
}

function managementError(error, res, next) {
  if (error.code === 11000) {
    return res.status(409).json({ status: "fail", message: "Email or phone already exists" });
  }
  if (error.name === "ValidationError" || error.name === "CastError") {
    return res.status(400).json({ status: "fail", message: "Invalid record data" });
  }
  return next(error);
}

router.patch("/manage/:section/:id", owner, async (req, res, next) => {
  try {
    const target = getManagedTarget(req, res);
    if (!target) return;
    const body = req.body;
    if (!body || typeof body !== "object" || Array.isArray(body) ||
        !Object.keys(body).length ||
        Object.keys(body).some((key) => !target.fields.includes(key))) {
      return res.status(400).json({ status: "fail", message: "Invalid editable fields" });
    }
    const update = {};
    for (const [key, value] of Object.entries(body)) {
      if (key === "price") {
        if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
          return res.status(400).json({ status: "fail", message: "Invalid price" });
        update[key] = value;
      } else {
        if (typeof value !== "string" || (!value.trim() && !(target.model === User && key === "phone")) || value.length > 2000)
          return res.status(400).json({ status: "fail", message: "Invalid text field" });
        const clean = value.trim();
        if (key === "email" && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) || clean.toLowerCase() === "admin@gmail.com"))
          return res.status(400).json({ status: "fail", message: "Invalid or protected email" });
        // Remove an optional blank user phone instead of storing duplicate empty strings.
        if (key === "phone" && target.model === User && !clean) continue;
        update[key] = clean;
      }
    }
    const stateField = target.model === TraderAd ? "adminStatus" : "accountStatus";
    target.filter[stateField] = { $ne: "deleted" };
    const updateDoc = {};
    if (Object.keys(update).length) updateDoc.$set = update;
    if (target.model === User && Object.prototype.hasOwnProperty.call(body, "phone") && !body.phone.trim())
      updateDoc.$unset = { phone: 1 };
    const updated = await target.model.findOneAndUpdate(
      target.filter, updateDoc, { new: true, runValidators: true, strict: "throw" }
    ).select("_id").lean();
    if (!updated) return res.status(404).json({ status: "fail", message: "Record not found or protected" });
    return res.json({ status: "success", message: "Record updated" });
  } catch (error) {
    return managementError(error, res, next);
  }
});

async function changeManagedStatus(req, res, next, deleted = false) {
  try {
    const target = getManagedTarget(req, res);
    if (!target) return;
    const status = deleted ? "deleted" : req.body?.status;
    if (!["active", "suspended", "deleted"].includes(status) || (!deleted && status === "deleted"))
      return res.status(400).json({ status: "fail", message: "Invalid account status" });
    const ad = target.model === TraderAd;
    const field = ad ? "adminStatus" : "accountStatus";
    // Fail explicitly if schema setup has not been deployed.
    if (!target.model.schema.path(field))
      return res.status(503).json({ status: "fail", message: "Account status schema is not configured" });
    const update = { [field]: status };
    if (ad) update.isActive = status === "active";
    if (!ad && status !== "active") update.isOnline = false;
    const updated = await target.model.findOneAndUpdate(
      target.filter, { $set: update }, { new: true, runValidators: true, strict: "throw" }
    ).select("_id").lean();
    if (!updated) return res.status(404).json({ status: "fail", message: "Record not found or protected" });
    return res.json({ status: "success", message: "Status updated", accountStatus: status });
  } catch (error) {
    return managementError(error, res, next);
  }
}

router.patch("/manage/:section/:id/status", owner, (req, res, next) =>
  changeManagedStatus(req, res, next, false)
);
router.delete("/manage/:section/:id", owner, (req, res, next) =>
  changeManagedStatus(req, res, next, true)
);

const staffFields = "_id fname lname email gender adminRole adminEnabled";
router.get(
  "/team",
  owner,
  async (req, res, next) => {
    try {
      const records = await User.find({
        isAdmin: true,
        adminRole: { $ne: null },
      })
        .select(staffFields)
        .sort({ fname: 1 })
        .lean();
      res.json({ status: "success", records });
    } catch (e) {
      next(e);
    }
  },
);
router.get("/staff", owner, async (req, res, next) => {
  try {
    const records = await User.find({
      isAdmin: true,
      adminRole: { $ne: null },
      _id: { $ne: req.adminActor.id },
    })
      .select(staffFields)
      .sort({ fname: 1 })
      .lean();
    res.json({ status: "success", records });
  } catch (e) {
    next(e);
  }
});
router.post("/staff", owner, async (req, res, next) => {
  try {
    const { email, role, createAccount, fname, lname, gender, password } =
      req.body || {};
    if (
      typeof email !== "string" ||
      require("joi").string().email().max(100).validate(email.trim()).error ||
      !Object.hasOwn(admin.roles, role)
    )
      return res
        .status(400)
        .json({ status: "fail", message: "Invalid email or role" });
    const address = email.trim().toLowerCase();
    if (address === "admin@gmail.com")
      return res
        .status(403)
        .json({ status: "fail", message: "Owner account is protected" });
    const user = await User.findOne({
      email: new RegExp(
        "^" + address.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "$",
        "i",
      ),
    }).select(staffFields + " isAdmin");
    if (user && String(user._id) === req.adminActor.id)
      return res
        .status(403)
        .json({ status: "fail", message: "Owner account is protected" });
    if (createAccount === true) {
      if (user)
        return res
          .status(409)
          .json({
            status: "fail",
            message: "Email already exists; use assign existing account",
          });
      if (
        typeof fname !== "string" ||
        typeof lname !== "string" ||
        fname.trim().length < 2 ||
        lname.trim().length < 2 ||
        fname.trim().length > 100 ||
        lname.trim().length > 100 ||
        !["male", "female"].includes(gender) ||
        typeof password !== "string" ||
        password.length < 12 ||
        Buffer.byteLength(password) > 72 ||
        password !== password.trim()
      )
        return res
          .status(400)
          .json({
            status: "fail",
            message:
              "Enter name, gender and a password of at least 12 characters (max 72 bytes)",
          });
      const hash = await require("bcrypt").hash(password, 12);
      await User.create({
        email: address,
        fname: fname.trim(),
        lname: lname.trim(),
        gender,
        password: hash,
        isAdmin: true,
        adminRole: role,
        adminEnabled: true,
        isVerified: false,
      });
      return res
        .status(201)
        .json({ status: "success", message: "Employee account created" });
    }
    if (!user)
      return res
        .status(404)
        .json({
          status: "fail",
          message: "Account not found; use create new account",
        });
    if (user.isAdmin && !user.adminRole)
      return res
        .status(409)
        .json({
          status: "fail",
          message: "Resolve existing legacy admin manually",
        });
    user.isAdmin = true;
    user.adminRole = role;
    user.adminEnabled = true;
    await user.save();
    res.json({ status: "success", message: "Employee access assigned" });
  } catch (e) {
    if (e.code === 11000)
      return res
        .status(409)
        .json({ status: "fail", message: "Email already exists" });
    next(e);
  }
});
router.post("/staff/:id/update", owner, async (req, res, next) => {
  try {
    const id = req.params.id;
    if (!/^[a-f0-9]{24}$/i.test(id) || id === String(req.adminActor.id))
      return res
        .status(400)
        .json({ status: "fail", message: "Invalid employee" });
    const { email, fname, lname, gender, role, adminEnabled, password } =
      req.body || {};
    if (
      typeof email !== "string" ||
      require("joi").string().email().max(100).validate(email.trim()).error ||
      typeof role !== "string" ||
      role === "owner" ||
      !Object.hasOwn(admin.roles, role) ||
      typeof adminEnabled !== "boolean" ||
      typeof fname !== "string" ||
      typeof lname !== "string" ||
      fname.trim().length < 2 ||
      lname.trim().length < 2 ||
      fname.trim().length > 100 ||
      lname.trim().length > 100 ||
      !["male", "female"].includes(gender)
    )
      return res
        .status(400)
        .json({ status: "fail", message: "Invalid employee details" });
    const address = email.trim().toLowerCase();
    if (address === "admin@gmail.com")
      return res
        .status(403)
        .json({ status: "fail", message: "Owner account is protected" });
    const filter = {
      _id: id,
      isAdmin: true,
      adminRole: { $nin: [null, "owner"] },
      email: { $not: /^admin@gmail\.com$/i },
    };
    const user = await User.findOne(filter).select(staffFields);
    if (!user)
      return res
        .status(404)
        .json({ status: "fail", message: "Employee not found" });
    const escaped = address.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (
      await User.exists({
        _id: { $ne: id },
        email: new RegExp("^" + escaped + "$", "i"),
      })
    )
      return res
        .status(409)
        .json({ status: "fail", message: "Email already exists" });
    const changes = {
      fname: fname.trim(),
      lname: lname.trim(),
      email: address,
      gender,
      adminRole: role,
      adminEnabled,
    };
    if (password !== undefined && password !== "") {
      if (
        typeof password !== "string" ||
        password.length < 12 ||
        Buffer.byteLength(password) > 72 ||
        password !== password.trim()
      )
        return res
          .status(400)
          .json({
            status: "fail",
            message: "Password must have at least 12 characters (max 72 bytes)",
          });
      changes.password = await require("bcrypt").hash(password, 12);
      changes.resetPasswordCode = null;
      changes.resetPasswordExpire = null;
    }
    if (address !== user.email) {
      changes.isVerified = false;
      changes.verificationCode = null;
      changes.resetPasswordCode = null;
      changes.resetPasswordExpire = null;
    }
    const record = await User.findOneAndUpdate(
      filter,
      { $set: changes },
      { new: true, runValidators: true },
    )
      .select(staffFields)
      .lean();
    if (!record)
      return res
        .status(404)
        .json({ status: "fail", message: "Employee not found" });
    res.json({ status: "success", message: "Employee updated", record });
  } catch (e) {
    if (e.code === 11000)
      return res
        .status(409)
        .json({ status: "fail", message: "Email already exists" });
    next(e);
  }
});
router.delete("/staff/:id", owner, async (req, res, next) => {
  try {
    if (
      !/^[a-f0-9]{24}$/i.test(req.params.id) ||
      req.params.id === req.adminActor.id
    )
      return res
        .status(400)
        .json({ status: "fail", message: "Invalid employee" });
    const found = await User.findOneAndUpdate(
      { _id: req.params.id, isAdmin: true, adminRole: { $ne: null } },
      { $set: { adminEnabled: false } },
      { new: true },
    );
    if (!found)
      return res
        .status(404)
        .json({ status: "fail", message: "Employee not found" });
    res.json({ status: "success", message: "Employee access revoked" });
  } catch (e) {
    next(e);
  }
});
router.get("/audit", owner, async (req, res, next) => {
  try {
    const page = Math.max(
      1,
      Math.min(100000, parseInt(req.query.page, 10) || 1),
    );
    const records = await Audit.find()
      .sort({ _id: -1 })
      .skip((page - 1) * 30)
      .limit(30)
      .lean();
    res.json({
      status: "success",
      records,
      page,
      total: await Audit.countDocuments(),
    });
  } catch (e) {
    next(e);
  }
});
router.patch("/customer-orders/:id/cancel", async (req, res, next) => {
  try {
    if (!admin.has(req.adminActor.role, "customerCancel"))
      return res
        .status(403)
        .json({ status: "fail", message: "Permission denied" });
    if (
      !/^[a-f0-9]{24}$/i.test(req.params.id) ||
      req.body?.customerRequested !== true
    )
      return res
        .status(400)
        .json({
          status: "fail",
          message: "Customer request confirmation required",
        });
    // Paid orders must be handled through the existing refund workflow, not a blind status change.
    const order = await Order.findOneAndUpdate(
      {
        _id: req.params.id,
        status: { $in: activeOrderStates },
        paymentMethod: "cash_on_delivery",
        paymentStatus: "pending",
      },
      { $set: { status: "cancelled" } },
      { new: true },
    ).select("_id status");
    if (!order)
      return res
        .status(409)
        .json({
          status: "fail",
          message:
            "Only unpaid cash orders can be cancelled here; other orders require refund review",
        });
    res.json({ status: "success", record: order });
  } catch (e) {
    next(e);
  }
});
function queryRecords(section, filter, page, limit) {
  const query = section.model
    .find(filter)
    .select(section.fields)
    .sort({ _id: -1 })
    .skip((page - 1) * limit)
    .limit(limit);
  for (const [field, model, select] of [
    ["user", User, "fname lname image isVerified"],
    ["driver", Driver, "firstname lastname image isVerified"],
    ["trader", Trader, "name institutionName image isVerified"],
  ]) {
    if (
      section.fields.split(" ").includes(field) &&
      ["ObjectId", "ObjectID"].includes(
        section.model.schema.path(field)?.instance,
      )
    )
      query.populate({ path: field, model, select });
  }
  return query.lean();
}
async function readRecords(req, res, next) {
  const input = req.method === "POST" ? req.body : req.query;
  if (!input || typeof input !== "object")
    return res
      .status(400)
      .json({ status: "fail", message: "Missing search parameters" });
  let section = sections.get(req.params.section);
  if (!section)
    return res.status(404).json({ status: "fail", message: "Unknown section" });
  if (!canRead(req.adminActor.role, req.params.section))
    return res
      .status(403)
      .json({ status: "fail", message: "Permission denied" });
  if (req.adminActor.role === "executive") {
    if (req.params.section === "trips") {
      section = { ...section, fields: "user driver fname lname phone startText destinationText vehicleCategory status createdAt" };
    } else if (req.params.section === "orders") {
      section = { ...section, fields: "user phone address status createdAt" };
    } else if (req.params.section === "users") {
      section = { ...section, filter: () => ({ isAdmin: { $ne: true } }) };
    }
  }
  const page = Math.min(100000, Math.max(1, parseInt(input.page, 10) || 1));
  const limit = 10;
  try {
    const base = section.filter ? section.filter(req) : {};
    const clauses = [base];
    const status = String(input.status || "");
    if (
      req.params.section === "trips" &&
      ["pending", "accepted", "started", "completed", "cancelled"].includes(
        status,
      )
    )
      clauses.push({ status });
    if (
      req.params.section === "orders" &&
      [
        "pending",
        "accepted",
        "shipped",
        "out_for_delivery",
        "completed",
        "rejected",
        "cancelled",
      ].includes(status)
    )
      clauses.push({ status });
    const q = String(input.q || input.search || "")
      .trim()
      .slice(0, 100);
    if (q) {
      const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const tokens = q.split(/\s+/).filter(Boolean);
      const textFields = section.fields
        .split(" ")
        .filter((f) => section.model.schema.path(f)?.instance === "String");
      const nameFields = (model) =>
        model === User
          ? ["fname", "lname", "email", "phone"]
          : model === Driver
            ? ["firstname", "lastname", "email", "phone", "carNumber"]
            : ["name", "institutionName", "email", "phone"];
      const related = [];
      for (const [field, model] of [
        ["user", User],
        ["driver", Driver],
        ["trader", Trader],
      ]) {
        if (
          section.model.schema.path(field)?.instance !== "ObjectId" &&
          section.model.schema.path(field)?.instance !== "ObjectID"
        )
          continue;
        const fields = nameFields(model).filter(
          (f) => model.schema.path(f)?.instance === "String",
        );
        const ids = await model
          .find({
            $and: tokens.map((t) => ({
              $or: fields.map((f) => ({ [f]: new RegExp(escape(t), "i") })),
            })),
          })
          .distinct("_id");
        if (ids.length) related.push({ [field]: { $in: ids } });
      }
      const direct = {
        $and: tokens.map((t) => {
          const regex = new RegExp(escape(t), "i");
          const matches = textFields.map((f) => ({ [f]: regex }));
          if (/^[a-fA-F0-9]{24}$/.test(t)) {
            matches.push({ _id: t });
            for (const f of section.fields.split(" "))
              if (
                ["ObjectId", "ObjectID"].includes(
                  section.model.schema.path(f)?.instance,
                )
              )
                matches.push({ [f]: t });
          }
          if (/^\d+(\.\d+)?$/.test(t))
            for (const f of section.fields.split(" "))
              if (section.model.schema.path(f)?.instance === "Number")
                matches.push({ [f]: Number(t) });
          if (section.model === Order) matches.push({ "items.title": regex });
          return matches.length ? { $or: matches } : { _id: null };
        }),
      };
      clauses.push({ $or: [direct, ...related] });
    }
    const filter = { $and: clauses };
    const [records, total] = await Promise.all([
      queryRecords(section, filter, page, limit),
      section.model.countDocuments(filter),
    ]);
    // Active and inactive ads for each trader, excluding soft-deleted ads.
    if (req.params.section === "traders" && records.length > 0) {
      const counts = await TraderAd.aggregate([
        {
          $match: {
            trader: { $in: records.map((record) => record._id) },
            adminStatus: { $ne: "deleted" },
          },
        },
        {
          $group: {
            _id: "$trader",
            count: { $sum: 1 },
          },
        },
      ]);

      const countsMap = new Map(
        counts.map((item) => [String(item._id), item.count]),
      );

      records.forEach((trader) => {
        trader.adsCount = countsMap.get(String(trader._id)) ?? 0;
      });
    }
    res.json({
      status: "success",
      records,
      total,
      page,
      limit,
      appliedQuery: q,
      appliedStatus: status,
      section: req.params.section,
      searchVersion: req.path.startsWith("/search-v5/") ? 5 : 4,
    });
  } catch (e) {
    next(e);
  }
}
router.get("/records/:section", readRecords);
router.post("/records/:section/search", readRecords);
router.post("/search-v5/:section", (req, res, next) => {
  if (
    !req.body ||
    typeof req.body.q !== "string" ||
    !Number.isInteger(req.body.page) ||
    typeof req.body.status !== "string"
  )
    return res
      .status(400)
      .json({ status: "fail", message: "V5 search body invalid" });
  return readRecords(req, res, next);
});

// Staff chat is limited to conversations in which the authenticated employee participates.
// The Firebase Admin SDK is used server-side so every action passes the RBAC/audit middleware.
const supportAllowed = (req, res, next) =>
  admin.has(req.adminActor.role, "supportChat")
    ? next()
    : res.status(403).json({ status: "fail", message: "Permission denied" });
const dbChat = () => require("../config/firebase").firestore();
const chatModels = { user: User, driver: Driver, trader: Trader };
const safeName = (v) =>
  String(
    v.name ||
      `${v.fname || v.firstname || ""} ${v.lname || v.lastname || ""}`.trim() ||
      "",
  ).slice(0, 200);
const chatId = (a, b) => [String(a), String(b)].sort().join("_");
const validId = (v) => typeof v === "string" && /^[a-f0-9]{24}$/i.test(v);
const iso = (v) =>
  v && typeof v.toDate === "function" ? v.toDate().toISOString() : null;
router.get("/support/contacts", supportAllowed, async (req, res, next) => {
  try {
    const q =
      typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
    const type = req.query.type;
    if (!Object.hasOwn(chatModels, type))
      return res
        .status(400)
        .json({ status: "fail", message: "Invalid contact type" });
    const model = chatModels[type];
    const fields = (
      type === "user"
        ? ["fname", "lname", "email"]
        : type === "driver"
          ? ["firstname", "lastname", "email", "phone"]
          : ["name", "institutionName", "email", "phone"]
    ).filter((f) => model.schema.path(f)?.instance === "String");
    const tokens = q.split(/\s+/).filter(Boolean);
    const filter = tokens.length
      ? {
          $and: tokens.map((t) => ({
            $or: fields.map((f) => ({
              [f]: new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i"),
            })),
          })),
        }
      : {};
    if (type === "user") filter.isAdmin = { $ne: true };
    const page = Math.min(
      100000,
      Math.max(1, parseInt(req.query.page, 10) || 1),
    );
    const limit = 20;
    const [total, rows] = await Promise.all([
      model.countDocuments(filter),
      model
        .find(filter)
        .select(fields.join(" ") + " image")
        .sort({ _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
    ]);
    res.json({
      status: "success",
      page,
      limit,
      total,
      records: rows.map((v) => ({
        id: String(v._id),
        name: safeName(v),
        type,
        image: v.image || "",
      })),
    });
  } catch (e) {
    next(e);
  }
});
router.get("/support/chats", supportAllowed, async (req, res, next) => {
  try {
    const actor = req.adminActor.id;
    const snap = await dbChat()
      .collection("conversations")
      .where("participants", "array-contains", actor)
      .limit(100)
      .get();
    const records = snap.docs
      .map((d) => {
        const v = d.data();
        const other = (v.participants || []).find((x) => x !== actor);
        return {
          id: d.id,
          receiverId: other,
          name: v.participantNames?.[other] || "",
          type: v.participantTypes?.[other] || "user",
          lastMessage: v.lastMessage || "",
          timestamp: iso(v.timestamp),
        };
      })
      .filter(
        (v) =>
          validId(v.receiverId) &&
          Object.hasOwn(chatModels, v.type) &&
          v.id === chatId(actor, v.receiverId),
      );
    records.sort((a, b) =>
      String(b.timestamp || "").localeCompare(String(a.timestamp || "")),
    );
    res.json({ status: "success", records });
  } catch (e) {
    next(e);
  }
});
router.get(
  "/support/chats/:id/messages",
  supportAllowed,
  async (req, res, next) => {
    try {
      const actor = req.adminActor.id;
      const parts = req.params.id.split("_");
      if (
        parts.length !== 2 ||
        !parts.every(validId) ||
        !parts.includes(actor) ||
        parts[0] === parts[1] ||
        req.params.id !== chatId(...parts)
      )
        return res
          .status(403)
          .json({ status: "fail", message: "Permission denied" });
      const ref = dbChat().collection("conversations").doc(req.params.id);
      const parent = await ref.get();
      if (!parent.exists) return res.json({ status: "success", records: [] });
      if (!parent.data().participants?.includes(actor))
        return res
          .status(403)
          .json({ status: "fail", message: "Permission denied" });
      const snap = await ref
        .collection("messages")
        .orderBy("timestamp", "desc")
        .limit(100)
        .get();
      res.json({
        status: "success",
        records: snap.docs.map((d) => {
          const v = d.data();
          return {
            id: d.id,
            text: v.text || "",
            senderId: v.senderId,
            senderName: v.senderName || "",
            timestamp: iso(v.timestamp),
          };
        }),
      });
    } catch (e) {
      next(e);
    }
  },
);
router.post(
  "/support/chats/:id/messages",
  supportAllowed,
  async (req, res, next) => {
    try {
      const actor = req.adminActor;
      const { receiverId, receiverType, text } = req.body || {};
      if (
        !validId(receiverId) ||
        receiverId === actor.id ||
        !Object.hasOwn(chatModels, receiverType) ||
        req.params.id !== chatId(actor.id, receiverId) ||
        typeof text !== "string" ||
        !text.trim() ||
        text.length > 2000
      )
        return res
          .status(400)
          .json({ status: "fail", message: "Invalid message" });
      const filter = { _id: receiverId };
      if (receiverType === "user") filter.isAdmin = { $ne: true };
      const recipient = await chatModels[receiverType]
        .findOne(filter)
        .select("name fname lname firstname lastname")
        .lean();
      if (!recipient)
        return res
          .status(404)
          .json({ status: "fail", message: "Recipient not found" });
      const firebase = require("../config/firebase");
      const db = dbChat();
      const ref = db.collection("conversations").doc(req.params.id);
      const stamp = firebase.firestore.FieldValue.serverTimestamp();
      const name = safeName(recipient);
      await db.runTransaction(async (tx) => {
        const previous = await tx.get(ref);
        if (
          previous.exists &&
          !previous.data().participants?.includes(actor.id)
        )
          throw new Error("Conversation access denied");
        tx.set(ref.collection("messages").doc(), {
          text: text.trim(),
          senderId: actor.id,
          receiverId,
          senderName: actor.name,
          receiverName: name,
          senderType: "user",
          receiverType,
          timestamp: stamp,
        });
        tx.set(
          ref,
          {
            participants: [actor.id, receiverId],
            participantNames: { [actor.id]: actor.name, [receiverId]: name },
            participantTypes: {
              [actor.id]: "user",
              [receiverId]: receiverType,
            },
            lastMessage: text.trim(),
            timestamp: stamp,
          },
          { merge: true },
        );
      });
      res.json({ status: "success" });
    } catch (e) {
      next(e);
    }
  },
);

const representative = require('../controllers/representativeController');
router.get('/representatives', representative.manager, representative.list);
router.post('/representatives', representative.manager, representative.createRepresentative);
router.get('/representatives/:id/visits', representative.manager, representative.details);
router.post('/representatives/:id/status', representative.manager, representative.setStatus);
router.get('/representatives/visits/pending', representative.manager, representative.pendingVisits);
router.post('/representatives/visits/:id/review', representative.manager, representative.reviewVisit);
module.exports = router;
