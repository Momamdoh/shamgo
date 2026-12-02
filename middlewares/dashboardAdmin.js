const jwt = require("jsonwebtoken");
const { User } = require("../models/User");
const Audit = require("../models/AdminAuditLog");
const roles = {
  executive: ["allRead"],
  accountant: ["financeRead", "reportsExport"],
  customer_service: ["currentOrders", "customerCancel", "supportChat"],
  review_support: ["supportChat"],
  field_agent: ["ownRegistrations"],
};
const has = (role, permission) =>
  role === "owner" || (roles[role] || []).includes(permission);
const fail = (res, code, message) =>
  res.status(code).json({ status: "fail", message });
function roleOf(user) {
  if (!user || !user.isAdmin || user.adminEnabled === false) return null;
  if (user.email === "admin@gmail.com") return "owner";
  return Object.hasOwn(roles, user.adminRole) ? user.adminRole : null;
}
async function admin(req, res, next) {
  const token = (req.headers.authorization || "").match(/^Bearer (.+)$/i)?.[1];
  if (!token) return fail(res, 401, "Authentication required");
  let claims;
  try {
    claims = jwt.verify(token, process.env.JWT_SECRET_KEY, {
      algorithms: ["HS256"],
    });
  } catch (e) {
    return fail(res, 401, "Invalid token");
  }
  if (claims.role !== "user" || !/^[a-f0-9]{24}$/i.test(claims.id || ""))
    return fail(res, 403, "Admin access required");
  try {
    const user = await User.findById(claims.id)
      .select("_id fname lname email isAdmin adminRole adminEnabled")
      .lean();
    const role = roleOf(user);
    if (!role) return fail(res, 403, "Admin access required");
    req.adminActor = {
      id: String(user._id),
      name: `${user.fname} ${user.lname}`,
      role,
    };
    req.user = {
      ...claims,
      _id: user._id,
      id: String(user._id),
      isAdmin: role === "owner",
    };
    const target = String(
      req.params.id ||
        req.params.orderId ||
        req.body?.driverId ||
        req.body?.traderId ||
        (req.path === "/staff" ? req.body?.email : null) ||
        req.params.section ||
        "",
    ).slice(0, 100);
    const log = await Audit.create({
      actorId: user._id,
      actorName: req.adminActor.name,
      actorRole: role,
      method: req.method,
      route: (req.baseUrl + req.path).slice(0, 300),
      target,
      action: req.method + " " + req.path,
    });
    let appStatus;
    const json = res.json.bind(res);
    res.json = (body) => {
      appStatus = typeof body?.status === "string" ? body.status : undefined;
      return json(body);
    };
    let done = false;
    const end = (outcome) => {
      if (done) return;
      done = true;
      Audit.updateOne(
        { _id: log._id },
        {
          $set: {
            outcome,
            httpStatus: res.statusCode,
            applicationStatus: appStatus,
            finishedAt: new Date(),
          },
        },
      ).catch((e) => console.error("Audit completion failed", e.message));
    };
    res.once("finish", () =>
      end(res.statusCode === 403 ? "denied" : "finished"),
    );
    res.once("close", () => end("aborted"));
    next();
  } catch (e) {
    next(e);
  }
}
function requirePermission(permission) {
  return [
    admin,
    (req, res, next) =>
      has(req.adminActor.role, permission)
        ? next()
        : fail(res, 403, "Permission denied"),
  ];
}
function protectStaff(req, res, next) {
  User.exists({ _id: req.params.id, isAdmin: true })
    .then((found) =>
      found ? fail(res, 403, "Use employee management") : next(),
    )
    .catch(next);
}
module.exports = Object.assign(admin, {
  has,
  roles,
  roleOf,
  requirePermission,
  protectStaff,
});
