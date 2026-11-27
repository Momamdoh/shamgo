const jwt = require("jsonwebtoken");
const { User } = require("../models/User");
module.exports = async (req, res, next) => {
  const token = (req.headers.authorization || "").match(/^Bearer (.+)$/i)?.[1];
  if (!token) return res.status(401).json({status:"fail",message:"Authentication required"});
  let claims;
  try { claims = jwt.verify(token, process.env.JWT_SECRET_KEY, {algorithms:["HS256"]}); }
  catch (_) { return res.status(401).json({status:"fail",message:"Invalid token"}); }
  if (claims.role !== "user" || claims.isAdmin !== true || !/^[a-f0-9]{24}$/i.test(claims.id || "")) return res.status(403).json({status:"fail",message:"Admin access required"});
  try {
    const user = await User.findOne({_id:claims.id,isAdmin:true}).select("_id").lean();
    if (!user) return res.status(403).json({status:"fail",message:"Admin access required"});
    req.user = {...claims,_id:user._id}; next();
  } catch (e) { next(e); }
};
